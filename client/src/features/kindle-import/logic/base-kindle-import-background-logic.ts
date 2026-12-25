import { Effect } from "effect";
import { LogicWithRPC } from "@/features/core/utils/rpc/logic-with-rpc";
import type { KindleImportSettings } from "@app/common/features/books/types";
import {
  SETTINGS_CONFIG,
  type UserDoc,
} from "@app/common/features/users/types";
import type { BackgroundModuleDeps } from "@/features/core/live/background-worker/common";
import { requireCurrentAccount } from "@/features/core/utils/require-current-account";
import type {
  KindleImportBrowserServiceInterface,
  KindleImportHttpServiceInterface,
} from "../services/types";
import type { KindleImportStorageInterface } from "../storage/types";
import { normalizeMarketplaceDomain } from "../utils/kindle-marketplace-domain";
import {
  applyKindleSchedule,
  normalizeSyncsPerDay,
} from "../utils/kindle-sync-schedule";
import type {
  KindleImportBackgroundEvent,
  KindleImportBackgroundRemoteInterface,
  KindleImportBackgroundState,
} from "./types";

export interface Deps extends BackgroundModuleDeps {
  kindleImportStorage: KindleImportStorageInterface;
  isCommandBridgeSender: (sender: chrome.runtime.MessageSender) => boolean;
  /** The current user from the profile cache; its settings hold the beta flag. */
  getCurrentUserProfile: () => Promise<UserDoc | null>;
  httpService: KindleImportHttpServiceInterface;
  browserService: KindleImportBrowserServiceInterface;
}

const request = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error) => error });

/** The Kindle settings of the signed-in account, in the state and stored. */
export abstract class BaseKindleImportBackgroundLogic extends LogicWithRPC<
  Deps,
  KindleImportBackgroundState,
  KindleImportBackgroundEvent,
  KindleImportBackgroundRemoteInterface
> {
  constructor(deps: Deps) {
    super({
      deps,
      initialState: {
        isSyncing: false,
        settings: null,
        needsReauth: false,
        lastError: null,
      },
    });
  }

  protected emitState(): void {
    this.events.emitDetached({
      type: "statusChanged",
      state: this.state as KindleImportBackgroundState,
    });
  }

  private getDefaultSettings(): KindleImportSettings {
    return { ...SETTINGS_CONFIG.kindleImport.config };
  }

  protected async getCurrentUserId(): Promise<string> {
    const userId = (await this.deps.services.auth.getCurrentUser())?.uid;
    if (!userId) {
      throw new Error("No current user");
    }
    return userId;
  }

  protected loadSettings(): Effect.Effect<KindleImportSettings, unknown> {
    return request(() => this.getCurrentUserId()).pipe(
      Effect.flatMap((userId) => this.loadSettingsOf(userId)),
    );
  }

  /** Fails after an account change, so no account gets the settings of another one. */
  protected loadSettingsOf(
    userId: string,
  ): Effect.Effect<KindleImportSettings, unknown> {
    const { services, storage } = this.deps;
    return Effect.gen({ self: this }, function* () {
      const settings = yield* request(() =>
        storage.user.getUserSettings(userId),
      );
      yield* requireCurrentAccount(services.auth, userId);
      return {
        ...this.getDefaultSettings(),
        ...(settings?.kindleImport?.config ?? {}),
      };
    });
  }

  /** Fails after an account change when the caller gives its account. */
  protected persistSettings(
    updates: Partial<KindleImportSettings>,
    expectedUserId?: string,
  ): Effect.Effect<KindleImportSettings, unknown> {
    const { user } = this.deps.storage;
    const checkAccount =
      expectedUserId === undefined
        ? Effect.void
        : requireCurrentAccount(this.deps.services.auth, expectedUserId);
    return Effect.gen({ self: this }, function* () {
      yield* checkAccount;
      const userId =
        expectedUserId ?? (yield* request(() => this.getCurrentUserId()));
      let nextKindleSettings: KindleImportSettings = {
        ...this.getDefaultSettings(),
        ...updates,
      };
      yield* user.updateUserSettings(userId, ({ kindleImport }) => {
        nextKindleSettings = {
          ...this.getDefaultSettings(),
          ...(kindleImport?.config ?? {}),
          ...updates,
        };
        return {
          kindleImport: {
            ...SETTINGS_CONFIG.kindleImport,
            ...(kindleImport ?? {}),
            config: nextKindleSettings,
          },
        };
      });
      yield* checkAccount;
      return nextKindleSettings;
    });
  }

  protected saveSettings(
    input: Parameters<
      KindleImportBackgroundRemoteInterface["updateSettings"]
    >[0],
    expectedUserId?: string,
  ): Effect.Effect<KindleImportSettings, unknown> {
    return Effect.gen({ self: this }, function* () {
      const existing = this.state.settings ?? (yield* this.loadSettings());
      const enabled = input.pause
        ? false
        : input.resume
          ? true
          : (input.enabled ?? existing.enabled);
      const settings = yield* this.persistSettings(
        {
          enabled,
          syncsPerDay: normalizeSyncsPerDay(
            input.syncsPerDay ?? existing.syncsPerDay,
          ),
          marketplaceDomain:
            input.marketplaceDomain === undefined
              ? existing.marketplaceDomain
              : input.marketplaceDomain
                ? normalizeMarketplaceDomain(input.marketplaceDomain)
                : null,
          lastSyncAt:
            input.lastSyncAt === undefined
              ? existing.lastSyncAt
              : input.lastSyncAt,
          status: input.status ?? existing.status,
          errorMessage:
            input.errorMessage === undefined
              ? existing.errorMessage
              : input.errorMessage,
        },
        expectedUserId,
      );
      this.setState({
        settings,
      });
      yield* applyKindleSchedule(this.deps, settings);
      this.emitState();
      return settings;
    }).pipe(Effect.catchDefect((defect) => Effect.fail(defect)));
  }
}
