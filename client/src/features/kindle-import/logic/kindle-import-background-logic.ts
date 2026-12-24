import { Effect } from "effect";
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
import type { BackgroundModuleDeps } from "@/features/core/live/background-worker/common";
import type {
  KindleImportBrowserServiceInterface,
  KindleImportHttpServiceInterface,
} from "../services/types";
import type { KindleImportAlarmStorageInterface } from "../storage/types";
import { normalizeMarketplaceDomain } from "../utils/kindle-marketplace-domain";
import {
  isKindleReauthError,
  isKindleReauthMessage,
} from "../utils/kindle-annotation-helpers";
import { mergeFetchedBooksWithNotebookDomBooks } from "../utils/kindle-book-save-inputs";
import type { ExtractedKindlePayload } from "../utils/kindle-library-parsing";
import {
  fetchKindlePayload,
  fetchLegacyDirectPayload,
} from "../utils/kindle-payload-fetch";
import { saveKindlePayload } from "../utils/kindle-payload-save";
import {
  createCommandBridgeMessageListener,
  createSyncPopupMessageListener,
} from "../utils/kindle-runtime-message-listeners";
import { filterPayloadForDelta } from "../utils/kindle-sync-delta";
import {
  DEFAULT_SYNCS_PER_DAY,
  normalizeSyncsPerDay,
} from "../utils/kindle-sync-schedule";

export interface Deps extends BackgroundModuleDeps {
  alarmStorage: KindleImportAlarmStorageInterface;
  isCommandBridgeSender: (sender: chrome.runtime.MessageSender) => boolean;
  /** The current user from the profile cache; its settings hold the beta flag. */
  getCurrentUserProfile: () => Promise<UserDoc | null>;
  httpService: KindleImportHttpServiceInterface;
  browserService: KindleImportBrowserServiceInterface;
}

const KINDLE_ALARM_NAME = "memex-kindle-import-sync";
const MIN_ALARM_PERIOD_MINUTES = 60;
const MAX_SYNC_ATTEMPTS = 4;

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
  async refreshForCurrentUser(): Promise<void> {
    try {
      if (!(await this.isFeatureEnabledForCurrentUser())) {
        return;
      }
      await this.reconcileAlarmOnStartup();
    } catch (error) {
      this.setState({
        lastError: error instanceof Error ? error.message : String(error),
      });
      this.emitState();
    }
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

  private async loadSettings(): Promise<KindleImportSettings> {
    const userId = await this.getCurrentUserId();
    const settings = await this.deps.storage.user.getUserSettings(userId);
    return {
      ...this.getDefaultSettings(),
      ...(settings?.kindleImport?.config ?? {}),
    };
  }

  private async persistSettings(
    updates: Partial<KindleImportSettings>,
  ): Promise<KindleImportSettings> {
    const userId = await this.getCurrentUserId();
    const existingSettings =
      (await this.deps.storage.user.getUserSettings(userId)) ??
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
    await this.deps.storage.user.setUserSettings(userId, nextSettings);
    return nextKindleSettings;
  }

  private async refreshStatus(): Promise<KindleImportBackgroundState> {
    const settings = await this.loadSettings();
    this.setState({
      settings,
    });
    this.emitState();
    return this.state as KindleImportBackgroundState;
  }

  async getStatus(): Promise<KindleImportBackgroundState> {
    const settings = await this.loadSettings();
    return {
      ...this.state,
      settings,
    };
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
    const existing = this.state.settings ?? (await this.loadSettings());
    const enabled = input.pause
      ? false
      : input.resume
        ? true
        : (input.enabled ?? existing.enabled);
    const settings = await this.persistSettings({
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
        input.lastSyncAt === undefined ? existing.lastSyncAt : input.lastSyncAt,
      status: input.status ?? existing.status,
      errorMessage:
        input.errorMessage === undefined
          ? existing.errorMessage
          : input.errorMessage,
    });
    this.setState({
      settings,
    });
    await this.syncAlarmFromSettings(settings);
    this.emitState();
    return settings;
  }

  async pause(): Promise<KindleImportSettings> {
    return this.updateSettings({ pause: true });
  }

  async resume(): Promise<KindleImportSettings> {
    return this.updateSettings({ resume: true });
  }

  private isAlarmEnabledForSettings(settings: KindleImportSettings): boolean {
    return settings.enabled;
  }

  private async reconcileAlarmOnStartup(): Promise<void> {
    if (!this.deps.browserService.canScheduleAlarm()) {
      return;
    }

    if (await this.deps.browserService.hasAlarm(KINDLE_ALARM_NAME)) {
      return;
    }

    const storedAlarmEnabled = await this.deps.alarmStorage.getEnabled();
    if (storedAlarmEnabled === false) {
      return;
    }

    try {
      const settings = (await this.refreshStatus()).settings;
      if (settings) {
        await this.syncAlarmFromSettings(settings);
      }
    } catch {
      return;
    }
  }

  private async syncAlarmFromSettings(
    settings: KindleImportSettings,
  ): Promise<void> {
    const alarmEnabled = this.isAlarmEnabledForSettings(settings);
    await this.deps.alarmStorage.setEnabled(alarmEnabled);

    if (!this.deps.browserService.canScheduleAlarm()) {
      return;
    }

    if (!alarmEnabled) {
      await this.deps.browserService.clearAlarm(KINDLE_ALARM_NAME);
      return;
    }

    const syncsPerDay =
      Number.isFinite(settings.syncsPerDay) && settings.syncsPerDay > 0
        ? settings.syncsPerDay
        : DEFAULT_SYNCS_PER_DAY;
    const periodInMinutes = Math.max(
      MIN_ALARM_PERIOD_MINUTES,
      1440 / syncsPerDay,
    );
    this.deps.browserService.scheduleAlarm({
      name: KINDLE_ALARM_NAME,
      periodInMinutes,
    });
  }

  private async runAutoSync(): Promise<void> {
    if (this.state.isSyncing) {
      return;
    }

    let settings: KindleImportSettings | null = null;
    try {
      settings = (await this.refreshStatus()).settings;
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Kindle import alarm failed to refresh settings";
      this.setState({ lastError: message });
      this.emitState();
      return;
    }

    if (!settings) {
      await this.deps.alarmStorage.setEnabled(false);
      return;
    }

    if (!settings.enabled) {
      await this.syncAlarmFromSettings(settings);
      return;
    }

    if (this.state.needsReauth) {
      return;
    }

    await this.manualSync({
      marketplaceDomain: settings.marketplaceDomain ?? undefined,
    }).catch((error) => {
      const message =
        error instanceof Error ? error.message : "Kindle import failed";
      this.setState({ lastError: message });
      this.emitState();
    });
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

  async startLoginFlow(input?: {
    marketplaceDomain?: string;
    syncsPerDay?: number;
  }): Promise<KindleImportSettings> {
    const marketplaceDomain = normalizeMarketplaceDomain(
      input?.marketplaceDomain ?? this.state.settings?.marketplaceDomain,
    );
    const syncsPerDay = input?.syncsPerDay ?? DEFAULT_SYNCS_PER_DAY;

    const settings = await this.updateSettings({
      marketplaceDomain,
      syncsPerDay,
    });
    await this.deps.browserService.createLoginTab(
      this.deps.httpService.getNotebookUrl(marketplaceDomain),
    );
    return settings;
  }

  private async runSync(params: {
    input?: KindleImportSyncInput;
    loadPayload: (params: {
      marketplaceDomain: string;
      since?: string | null;
    }) => Promise<ExtractedKindlePayload>;
  }): Promise<KindleImportBackgroundState> {
    if (this.state.isSyncing) {
      return this.state as KindleImportBackgroundState;
    }

    this.setState({ isSyncing: true, lastError: null, needsReauth: false });
    this.emitState();

    let startedMarketplaceDomain: string | null = null;
    try {
      const existingSettings =
        this.state.settings ?? (await this.loadSettings());
      const marketplaceDomain = normalizeMarketplaceDomain(
        params.input?.marketplaceDomain ?? existingSettings.marketplaceDomain,
      );
      const syncMode =
        params.input?.mode ?? (existingSettings.lastSyncAt ? "delta" : "full");
      const deltaSince =
        syncMode === "delta"
          ? (params.input?.since ?? existingSettings.lastSyncAt)
          : null;
      const userId = await this.getCurrentUserId();
      const runningSettings = await this.persistSettings({
        marketplaceDomain,
        status: "running",
        errorMessage: null,
      });
      startedMarketplaceDomain = marketplaceDomain;
      this.setState({ settings: runningSettings });
      this.emitState();

      const payload = await params.loadPayload({
        marketplaceDomain,
        since: deltaSince,
      });
      const payloadToSave =
        syncMode === "delta"
          ? filterPayloadForDelta({
              payload,
              since: deltaSince,
            })
          : payload;
      for (let attempt = 1; attempt <= MAX_SYNC_ATTEMPTS; attempt += 1) {
        try {
          await saveKindlePayload(
            {
              cloudFunctions: this.deps.services.cloudFunctions,
              logger: this.deps.services.logger,
            },
            {
              payload: payloadToSave,
              userId,
            },
          );
          break;
        } catch (error) {
          if (isKindleReauthError(error)) {
            throw error;
          }
          if (attempt >= MAX_SYNC_ATTEMPTS) {
            throw error;
          }
          this.deps.services.logger.warn(
            "Kindle import save attempt failed; retrying",
            {
              attempt,
              maxAttempts: MAX_SYNC_ATTEMPTS,
              error,
            },
          );
        }
      }
      await this.updateSettings({
        marketplaceDomain,
        lastSyncAt: new Date().toISOString(),
        status: "success",
        errorMessage: null,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Kindle import failed";
      this.deps.services.errorHandling.captureError(error, {
        context: "kindle-import:sync",
        errorClass: "yellow",
      });
      this.setState({
        lastError: message,
        needsReauth: isKindleReauthMessage(message),
      });
      if (startedMarketplaceDomain != null) {
        try {
          await this.updateSettings({
            marketplaceDomain: startedMarketplaceDomain,
            status: "error",
            errorMessage: message,
          });
        } catch (settingsError) {
          this.deps.services.errorHandling.captureError(settingsError, {
            context: "kindle-import:save-sync-error",
            errorClass: "yellow",
          });
        }
      }
      throw error;
    } finally {
      this.setState({ isSyncing: false });
      this.emitState();
    }

    return this.state as KindleImportBackgroundState;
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
    return this.runSync({
      input,
      loadPayload: ({ marketplaceDomain, since }) =>
        Effect.runPromise(
          fetchKindlePayload(this.getPayloadFetchDeps(), {
            marketplaceDomain,
            since,
          }),
        ),
    });
  }

  private mergeNotebookDomPayload(
    marketplaceDomain: string,
    payload: KindleNotebookDomPayload,
  ): Effect.Effect<ExtractedKindlePayload, unknown> {
    return Effect.gen({ self: this }, function* () {
      const directPayload = yield* fetchLegacyDirectPayload(
        this.getPayloadFetchDeps(),
        marketplaceDomain,
      );
      if (directPayload.loggedOut) {
        return yield* Effect.fail(
          new Error("Kindle session needs reauthentication"),
        );
      }
      if (payload.annotations.length === 0) {
        this.deps.services.logger.warn(
          "Kindle Notebook DOM scrape returned no annotations",
          { bookCount: payload.books.length },
        );
      }
      const books = yield* Effect.try({
        try: () =>
          mergeFetchedBooksWithNotebookDomBooks({
            fetchedBooks: directPayload.books,
            notebookBooks: payload.books,
          }),
        catch: (error) => error,
      });
      return {
        books,
        annotations: payload.annotations,
        diagnostics: payload.diagnostics,
      };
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
        Effect.runPromise(
          this.mergeNotebookDomPayload(marketplaceDomain, input.payload),
        ),
    });
  }
}
