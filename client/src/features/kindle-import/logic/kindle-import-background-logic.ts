import { Cause, Effect, Result } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { LogicWithRPC } from "@/features/core/utils/rpc/logic-with-rpc";
import type { KindleImportSettings } from "@app/common/features/books/types";
import { SETTINGS_CONFIG } from "@app/common/features/users/types";
import type { UserDoc } from "@app/common/features/users/types";
import {
  createFeatureFlagAccessContext,
  isFeatureFlagEnabled,
} from "@app/common/features/core/utils/settings/feature-flag-access";
import { KINDLE_IMPORT_FEATURE_FLAG_ID } from "@app/common/features/feature-flags/types";
import type { EnrichKindleClippingsBooksOutput } from "@app/common/features/kindle-clippings/types";
import type {
  KindleImportBackgroundEvent,
  KindleImportBackgroundRemoteInterface,
  KindleImportBackgroundState,
  KindleImportSyncInput,
  KindleNotebookDomPayload,
} from "./types";
import {
  isAccountChangedError,
  requireCurrentAccount,
} from "@/features/core/utils/require-current-account";
import type { BackgroundModuleDeps } from "@/features/core/live/background-worker/common";
import type {
  KindleImportBrowserServiceInterface,
  KindleImportHttpServiceInterface,
} from "../services/types";
import type {
  KindleHeldHighlightsStorageInterface,
  KindleImportAlarmStorageInterface,
} from "../storage/types";
import { normalizeMarketplaceDomain } from "../utils/kindle-marketplace-domain";
import { isKindleReauthMessage } from "../utils/kindle-annotation-helpers";
import type { ExtractedKindlePayload } from "../utils/kindle-library-parsing";
import { formatUnmatchedHighlightsMessage } from "../utils/kindle-held-highlights";
import { fetchPayloadForNotebookDom } from "../utils/kindle-notebook-dom-payload";
import { fetchKindlePayload } from "../utils/kindle-payload-fetch";
import { saveSyncedPayload } from "../utils/kindle-synced-payload-save";
import {
  createCommandBridgeMessageListener,
  createSyncPopupMessageListener,
} from "../utils/kindle-runtime-message-listeners";
import { filterPayloadForDelta } from "../utils/kindle-sync-delta";
import {
  applyKindleSchedule,
  DEFAULT_SYNCS_PER_DAY,
  KINDLE_ALARM_NAME,
  normalizeSyncsPerDay,
} from "../utils/kindle-sync-schedule";

export interface Deps extends BackgroundModuleDeps {
  alarmStorage: KindleImportAlarmStorageInterface;
  heldHighlightsStorage: KindleHeldHighlightsStorageInterface;
  isCommandBridgeSender: (sender: chrome.runtime.MessageSender) => boolean;
  /** The current user from the profile cache; its settings hold the beta flag. */
  getCurrentUserProfile: () => Promise<UserDoc | null>;
  httpService: KindleImportHttpServiceInterface;
  browserService: KindleImportBrowserServiceInterface;
}

const request = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error) => error });

export class KindleImportBackgroundLogic extends LogicWithRPC<
  Deps,
  KindleImportBackgroundState,
  KindleImportBackgroundEvent,
  KindleImportBackgroundRemoteInterface
> {
  remoteInterface: KindleImportBackgroundRemoteInterface = {
    getStatus: this.getStatus,
    startLoginFlow: this.startLoginFlow,
    manualSync: this.manualSync,
    manualSyncFromNotebookDom: this.manualSyncFromNotebookDom,
    updateSettings: this.updateSettings,
    enrichClippingBookMetadata: this.enrichClippingBookMetadata,
    pause: this.pause,
    resume: this.resume,
    events: this.events,
  };

  /** The user asked for the running sync, also while it ran. */
  private isUserSync = false;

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

  protected async onInitialize(): Promise<void> {
    this.registerCleanup(
      this.deps.browserService.onAlarm(KINDLE_ALARM_NAME, () => {
        void this.runAutoSync();
      }),
    );
    this.setupRuntimeMessageListeners();
  }

  /** The extension calls this after module initialization for the current user. */
  refreshForCurrentUser(): Promise<void> {
    return runBoundaryEffect(
      Effect.gen({ self: this }, function* () {
        if (yield* request(() => this.isFeatureEnabledForCurrentUser())) {
          yield* this.reconcileAlarmOnStartup();
        }
      }).pipe(this.reportScheduleFailure("kindle-import:start-schedule")),
    );
  }

  /** Nobody waits for the schedule, so its failure goes to the error report and the status. */
  private reportScheduleFailure(context: string) {
    return (work: Effect.Effect<void, unknown>): Effect.Effect<void> =>
      work.pipe(
        Effect.catchCause((cause) =>
          Effect.sync(() => {
            const error = Cause.squash(cause);
            if (isAccountChangedError(error)) return;
            this.deps.services.errorHandling.captureError(error, {
              context,
              errorClass: "yellow",
            });
            this.setLastError(
              error instanceof Error ? error.message : String(error),
            );
          }),
        ),
      );
  }

  private setLastError(lastError: string): void {
    this.setState({ lastError });
    this.emitState();
  }

  private async isFeatureEnabledForCurrentUser(): Promise<boolean> {
    const user = await this.deps.getCurrentUserProfile();
    return isFeatureFlagEnabled({
      flagId: KINDLE_IMPORT_FEATURE_FLAG_ID,
      config: user?.settings?.featureFlags?.config,
      context: createFeatureFlagAccessContext({
        user,
        runtimeConfig: this.deps.services.runtimeConfig,
      }),
    });
  }

  private emitState(): void {
    this.events.emitDetached({
      type: "statusChanged",
      state: this.state as KindleImportBackgroundState,
    });
  }

  private getDefaultSettings(): KindleImportSettings {
    return { ...SETTINGS_CONFIG.kindleImport.config };
  }

  private async getCurrentUserId(): Promise<string> {
    const userId = (await this.deps.services.auth.getCurrentUser())?.uid;
    if (!userId) {
      throw new Error("No current user");
    }
    return userId;
  }

  private loadSettings(): Effect.Effect<KindleImportSettings, unknown> {
    return request(() => this.getCurrentUserId()).pipe(
      Effect.flatMap((userId) => this.loadSettingsOf(userId)),
    );
  }

  /** Fails after an account change, so no account gets the settings of another one. */
  private loadSettingsOf(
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
  private persistSettings(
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
      const existingSettings =
        (yield* request(() => user.getUserSettings(userId))) ??
        structuredClone(SETTINGS_CONFIG);
      const nextKindleSettings: KindleImportSettings = {
        ...this.getDefaultSettings(),
        ...(existingSettings.kindleImport?.config ?? {}),
        ...updates,
      };
      const nextSettings = {
        ...existingSettings,
        kindleImport: {
          ...SETTINGS_CONFIG.kindleImport,
          ...(existingSettings.kindleImport ?? {}),
          config: nextKindleSettings,
        },
      };
      yield* request(() => user.setUserSettings(userId, nextSettings));
      yield* checkAccount;
      return nextKindleSettings;
    });
  }

  getStatus(): Promise<KindleImportBackgroundState> {
    return runBoundaryEffect(
      this.loadSettings().pipe(
        Effect.map((settings) => ({ ...this.state, settings })),
      ),
    );
  }

  async enrichClippingBookMetadata(
    input: Parameters<
      KindleImportBackgroundRemoteInterface["enrichClippingBookMetadata"]
    >[0],
  ): ReturnType<
    KindleImportBackgroundRemoteInterface["enrichClippingBookMetadata"]
  > {
    if (input.books.length === 0) {
      return { books: [] };
    }

    const response = (await this.deps.services.cloudFunctions.callFunction(
      "enrich-kindle-clippings-books",
      {
        books: input.books,
        enrich: true,
      },
    )) as EnrichKindleClippingsBooksOutput;

    return { books: response.books ?? [] };
  }

  async updateSettings(
    input: Parameters<
      KindleImportBackgroundRemoteInterface["updateSettings"]
    >[0],
  ): Promise<KindleImportSettings> {
    return runBoundaryEffect(this.saveSettings(input));
  }

  private saveSettings(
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

  async pause(): Promise<KindleImportSettings> {
    return this.updateSettings({ pause: true });
  }

  async resume(): Promise<KindleImportSettings> {
    return this.updateSettings({ resume: true });
  }

  private reconcileAlarmOnStartup(): Effect.Effect<void, unknown> {
    const { alarmStorage, browserService, services } = this.deps;
    return Effect.gen({ self: this }, function* () {
      if (!browserService.canScheduleAlarm()) return;
      if (yield* request(() => browserService.hasAlarm(KINDLE_ALARM_NAME))) {
        return;
      }
      if ((yield* request(() => alarmStorage.getEnabled())) === false) return;
      const user = yield* request(() => services.auth.getCurrentUser());
      // A signed-out user has no schedule to restore.
      if (!user) return;
      const settings = yield* this.loadSettingsOf(user.uid);
      this.setState({ settings });
      this.emitState();
      yield* applyKindleSchedule(this.deps, settings);
    });
  }

  private runAutoSync(): Promise<void> {
    return runBoundaryEffect(
      Effect.gen({ self: this }, function* () {
        if (this.state.isSyncing) return;
        const user = yield* request(() =>
          this.deps.services.auth.getCurrentUser(),
        );
        // An alarm also fires while nobody is signed in.
        if (!user) return this.setLastError("No current user");
        const settings = yield* this.loadSettingsOf(user.uid);
        this.setState({ settings });
        this.emitState();
        if (!settings.enabled) {
          yield* applyKindleSchedule(this.deps, settings);
          return;
        }
        if (this.state.needsReauth) return;
        // The sync reports its own failure and keeps it in the status.
        yield* Effect.ignore(
          request(() =>
            this.syncFromKindle(
              { marketplaceDomain: settings.marketplaceDomain ?? undefined },
              { isAutomatic: true },
            ),
          ),
        );
      }).pipe(this.reportScheduleFailure("kindle-import:alarm")),
    );
  }

  private setupRuntimeMessageListeners(): void {
    this.registerCleanup(
      this.deps.browserService.onRuntimeMessage(
        createSyncPopupMessageListener({
          browserService: this.deps.browserService,
          updateSettings: (input) => this.updateSettings(input),
        }),
      ),
    );
    this.registerCleanup(
      this.deps.browserService.onRuntimeMessage(
        createCommandBridgeMessageListener({
          isCommandBridgeSender: (sender) =>
            this.deps.isCommandBridgeSender(sender),
          manualSync: (input) => this.manualSync(input),
          startLoginFlow: (input) => this.startLoginFlow(input),
        }),
      ),
    );
  }

  startLoginFlow(input?: {
    marketplaceDomain?: string;
    syncsPerDay?: number;
  }): Promise<KindleImportSettings> {
    const { browserService, httpService } = this.deps;
    return runBoundaryEffect(
      Effect.gen({ self: this }, function* () {
        const marketplaceDomain = normalizeMarketplaceDomain(
          input?.marketplaceDomain ?? this.state.settings?.marketplaceDomain,
        );
        const settings = yield* this.saveSettings({
          marketplaceDomain,
          syncsPerDay: input?.syncsPerDay ?? DEFAULT_SYNCS_PER_DAY,
        });
        yield* request(() =>
          browserService.createLoginTab(
            httpService.getNotebookUrl(marketplaceDomain),
          ),
        );
        return settings;
      }),
    );
  }

  /**
   * Syncs for the account that is signed in now. After an account change the
   * sync fails, and it stores nothing for the next account.
   */
  private async runSync(params: {
    input?: KindleImportSyncInput;
    isAutomatic?: boolean;
    loadPayload: (params: {
      marketplaceDomain: string;
      since?: string | null;
    }) => Effect.Effect<ExtractedKindlePayload, unknown>;
  }): Promise<KindleImportBackgroundState> {
    if (this.state.isSyncing) {
      this.isUserSync ||= !params.isAutomatic;
      return this.state as KindleImportBackgroundState;
    }
    this.isUserSync = !params.isAutomatic;

    this.setState({ isSyncing: true, lastError: null, needsReauth: false });
    this.emitState();

    let started: { marketplaceDomain: string; userId: string } | undefined;
    const sync = Effect.gen({ self: this }, function* () {
      const userId = yield* request(() => this.getCurrentUserId());
      const existingSettings =
        this.state.settings ?? (yield* this.loadSettings());
      const marketplaceDomain = normalizeMarketplaceDomain(
        params.input?.marketplaceDomain ?? existingSettings.marketplaceDomain,
      );
      const syncMode =
        params.input?.mode ?? (existingSettings.lastSyncAt ? "delta" : "full");
      const deltaSince =
        syncMode === "delta"
          ? (params.input?.since ?? existingSettings.lastSyncAt)
          : null;
      const runningSettings = yield* this.persistSettings(
        { marketplaceDomain, status: "running", errorMessage: null },
        userId,
      );
      started = { marketplaceDomain, userId };
      this.setState({ settings: runningSettings });
      this.emitState();

      const payload = yield* params.loadPayload({
        marketplaceDomain,
        since: deltaSince,
      });
      const payloadToSave =
        syncMode === "delta"
          ? filterPayloadForDelta({ payload, since: deltaSince })
          : payload;
      const saved = yield* saveSyncedPayload(this.deps, {
        payload: payloadToSave,
        userId,
        lastSyncAt: existingSettings.lastSyncAt ?? null,
        isFullSyncRequested: params.input?.mode === "full",
      });
      const isComplete = saved.unmatchedCount === 0;
      yield* this.saveSettings(
        {
          marketplaceDomain,
          // Without a new time, the next sync reads the same highlights again.
          ...(isComplete && { lastSyncAt: new Date().toISOString() }),
          status: "success",
          errorMessage:
            !isComplete && (this.isUserSync || saved.isNewUnmatchedSet)
              ? formatUnmatchedHighlightsMessage(saved.unmatchedCount)
              : null,
        },
        userId,
      );
      if (!isComplete) yield* saved.remember;
    });

    return runBoundaryEffect(
      sync.pipe(
        Effect.catchDefect((defect) => Effect.fail(defect)),
        Effect.tapError((error) => this.finishFailedSync(error, started)),
        Effect.ensuring(
          Effect.sync(() => {
            this.setState({ isSyncing: false });
            this.emitState();
          }),
        ),
        Effect.map(() => this.state as KindleImportBackgroundState),
      ),
    );
  }

  private finishFailedSync(
    error: unknown,
    started: { marketplaceDomain: string; userId: string } | undefined,
  ): Effect.Effect<void> {
    return Effect.gen({ self: this }, function* () {
      const { errorHandling } = this.deps.services;
      const message =
        error instanceof Error ? error.message : "Kindle import failed";
      errorHandling.captureError(error, {
        context: "kindle-import:sync",
        errorClass: "yellow",
      });
      this.setState({
        lastError: message,
        needsReauth: isKindleReauthMessage(message),
      });
      let settingsError: unknown = error;
      if (started && !isAccountChangedError(error)) {
        const stored = yield* Effect.result(
          this.saveSettings(
            {
              marketplaceDomain: started.marketplaceDomain,
              status: "error",
              errorMessage: message,
            },
            started.userId,
          ),
        );
        if (Result.isSuccess(stored)) return;
        settingsError = stored.failure;
        if (!isAccountChangedError(settingsError)) {
          errorHandling.captureError(settingsError, {
            context: "kindle-import:save-sync-error",
            errorClass: "yellow",
          });
        }
      }
      // The next account must not start from the settings of this one.
      if (isAccountChangedError(settingsError)) {
        this.setState({ settings: null });
      }
    });
  }

  private getPayloadFetchDeps() {
    return {
      httpService: this.deps.httpService,
      browserService: this.deps.browserService,
      logger: this.deps.services.logger,
    };
  }

  async manualSync(
    input?: KindleImportSyncInput,
  ): Promise<KindleImportBackgroundState> {
    return this.syncFromKindle(input);
  }

  private syncFromKindle(
    input?: KindleImportSyncInput,
    options?: { isAutomatic: boolean },
  ): Promise<KindleImportBackgroundState> {
    return this.runSync({
      input,
      ...options,
      loadPayload: ({ marketplaceDomain, since }) =>
        fetchKindlePayload(this.getPayloadFetchDeps(), {
          marketplaceDomain,
          since,
        }),
    });
  }

  async manualSyncFromNotebookDom(
    input: KindleImportSyncInput & {
      payload: KindleNotebookDomPayload;
    },
  ): Promise<KindleImportBackgroundState> {
    return this.runSync({
      input,
      loadPayload: ({ marketplaceDomain }) =>
        fetchPayloadForNotebookDom(this.getPayloadFetchDeps(), {
          marketplaceDomain,
          payload: input.payload,
        }),
    });
  }
}
