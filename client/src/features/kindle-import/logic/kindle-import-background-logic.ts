import { Cause, Effect, Result } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type { KindleImportSettings } from "@app/common/features/books/types";
import {
  createFeatureFlagAccessContext,
  isFeatureFlagEnabled,
} from "@app/common/features/core/utils/settings/feature-flag-access";
import { KINDLE_IMPORT_FEATURE_FLAG_ID } from "@app/common/features/feature-flags/types";
import type { EnrichKindleClippingsBooksOutput } from "@app/common/features/kindle-clippings/types";
import type {
  KindleImportBackgroundRemoteInterface,
  KindleImportBackgroundState,
  KindleImportSyncInput,
  KindleNotebookDomPayload,
} from "./types";
import type { KindleHeldHighlights } from "../storage/types";
import { isAccountChangedError } from "@/features/core/utils/require-current-account";
import { BaseKindleImportBackgroundLogic } from "./base-kindle-import-background-logic";
import { normalizeMarketplaceDomain } from "../utils/kindle-marketplace-domain";
import {
  isKindleReauthError,
  isKindleReauthMessage,
} from "../utils/kindle-annotation-helpers";
import type { ExtractedKindlePayload } from "../utils/kindle-library-parsing";
import {
  fingerprintKindleHighlights,
  formatUnmatchedHighlightsMessage,
  getNextHeldHighlights,
  hasNewUnmatchedSet,
  selectChangedHighlights,
} from "../utils/kindle-held-highlights";
import { fetchPayloadForNotebookDom } from "../utils/kindle-notebook-dom-payload";
import { fetchKindlePayload } from "../utils/kindle-payload-fetch";
import { saveKindlePayload } from "../utils/kindle-payload-save";
import {
  createCommandBridgeMessageListener,
  createSyncPopupMessageListener,
} from "../utils/kindle-runtime-message-listeners";
import { filterPayloadForDelta } from "../utils/kindle-sync-delta";
import {
  applyKindleSchedule,
  DEFAULT_SYNCS_PER_DAY,
  KINDLE_ALARM_NAME,
} from "../utils/kindle-sync-schedule";

const MAX_SAVE_ATTEMPTS = 4;

const request = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error) => error });

export class KindleImportBackgroundLogic extends BaseKindleImportBackgroundLogic {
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
  /** A user who asks for a sync while one runs waits for its result. */
  private runningSync: Promise<KindleImportBackgroundState> | null = null;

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
    const { errorHandling } = this.deps.services;
    return (work: Effect.Effect<void, unknown>): Effect.Effect<void> =>
      work.pipe(
        Effect.catchCause((cause) =>
          Effect.sync(() => {
            const error = Cause.squash(cause);
            if (isAccountChangedError(error)) return;
            // oxlint-disable-next-line architecture/logic-signal -- Background Logic: no UI page closes, so schedule failures are always reported.
            errorHandling.captureError(error, {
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

  async pause(): Promise<KindleImportSettings> {
    return this.updateSettings({ pause: true });
  }

  async resume(): Promise<KindleImportSettings> {
    return this.updateSettings({ resume: true });
  }

  private reconcileAlarmOnStartup(): Effect.Effect<void, unknown> {
    const { kindleImportStorage, browserService, services } = this.deps;
    return Effect.gen({ self: this }, function* () {
      if (!browserService.canScheduleAlarm()) return;
      if (yield* request(() => browserService.hasAlarm(KINDLE_ALARM_NAME))) {
        return;
      }
      if (
        (yield* request(() => kindleImportStorage.getAlarmEnabled())) === false
      )
        return;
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
  private runSync(params: {
    input?: KindleImportSyncInput;
    isAutomatic?: boolean;
    loadPayload: (params: {
      marketplaceDomain: string;
      since?: string | null;
    }) => Effect.Effect<ExtractedKindlePayload, unknown>;
  }): Promise<KindleImportBackgroundState> {
    if (this.runningSync) {
      this.isUserSync ||= !params.isAutomatic;
      return this.runningSync;
    }
    this.isUserSync = !params.isAutomatic;
    const { promise, resolve } =
      Promise.withResolvers<KindleImportBackgroundState>();
    this.runningSync = promise;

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
      yield* this.saveSyncedHighlights({
        payload: payloadToSave,
        marketplaceDomain,
        userId,
        isFullSyncRequested: params.input?.mode === "full",
      });
    });

    resolve(
      runBoundaryEffect(
        sync.pipe(
          Effect.catchDefect((defect) => Effect.fail(defect)),
          Effect.tapError((error) => this.finishFailedSync(error, started)),
          Effect.ensuring(
            Effect.sync(() => {
              this.runningSync = null;
              this.setState({ isSyncing: false });
              this.emitState();
            }),
          ),
          Effect.map(() => this.state as KindleImportBackgroundState),
        ),
      ),
    );
    return promise;
  }

  /**
   * Saves the highlights that have a book, and then the result of the sync. A
   * highlight that Memex already has is sent again only when it changed on
   * Amazon, because that replaces the changes that the user made in Memex.
   */
  private saveSyncedHighlights(params: {
    payload: ExtractedKindlePayload;
    marketplaceDomain: string;
    userId: string;
    isFullSyncRequested: boolean;
  }): Effect.Effect<void, unknown> {
    const { payload, marketplaceDomain, userId } = params;
    const { kindleImportStorage, storage } = this.deps;
    return Effect.gen({ self: this }, function* () {
      const held = yield* kindleImportStorage.getHeldHighlights(userId);
      const fingerprints = yield* fingerprintKindleHighlights(
        payload.annotations,
      );
      const readContent = (ids: string[]) =>
        storage.aiChat.getContentEntitiesByAnyIds(userId, ids);
      const { matched, unmatched } = yield* this.savePayload({
        readContent,
        payload,
        userId,
        selectHighlights: (highlights) =>
          params.isFullSyncRequested
            ? Effect.succeed(highlights)
            : selectChangedHighlights({
                highlights,
                fingerprints,
                held,
                readContent,
              }),
      });
      const nextHeld = getNextHeldHighlights({
        matched,
        unmatched,
        fingerprints,
        held,
      });
      yield* this.saveSyncResult({
        marketplaceDomain,
        userId,
        unmatchedCount: unmatched.length,
        nextHeld,
        isNewSet: hasNewUnmatchedSet(held, nextHeld),
      });
    });
  }

  /**
   * The record of the saved highlights comes first. When the browser stops the
   * extension after it, the next sync does not send these highlights again.
   */
  private saveSyncResult(params: {
    marketplaceDomain: string;
    userId: string;
    unmatchedCount: number;
    nextHeld: KindleHeldHighlights;
    isNewSet: boolean;
  }): Effect.Effect<void, unknown> {
    const { marketplaceDomain, userId, unmatchedCount, isNewSet } = params;
    const { kindleImportStorage } = this.deps;
    const isComplete = unmatchedCount === 0;
    return Effect.gen({ self: this }, function* () {
      yield* kindleImportStorage.setHeldHighlights(userId, params.nextHeld);
      let isUserSync: boolean;
      do {
        ({ isUserSync } = this);
        yield* this.saveSettings(
          {
            marketplaceDomain,
            // Without a new time, the next sync reads the same highlights again.
            ...(isComplete && { lastSyncAt: new Date().toISOString() }),
            status: "success",
            errorMessage:
              !isComplete && (isUserSync || isNewSet)
                ? formatUnmatchedHighlightsMessage(unmatchedCount)
                : null,
          },
          userId,
        );
        // A user who joined during the save also gets the message.
      } while (isUserSync !== this.isUserSync);
    });
  }

  private savePayload(params: Parameters<typeof saveKindlePayload>[1]) {
    const { auth, cloudFunctions, logger } = this.deps.services;
    return Effect.gen(function* () {
      for (let attempt = 1; ; attempt += 1) {
        const saved = yield* Effect.result(
          saveKindlePayload({ auth, cloudFunctions, logger }, params),
        );
        if (Result.isSuccess(saved)) return saved.success;
        const error = saved.failure;
        if (
          isKindleReauthError(error) ||
          isAccountChangedError(error) ||
          attempt >= MAX_SAVE_ATTEMPTS
        ) {
          return yield* Effect.fail(error);
        }
        // oxlint-disable-next-line architecture/logic-signal -- Background Logic: no UI page closes, so retry warnings are always logged.
        logger.warn("Kindle import save attempt failed; retrying", {
          attempt,
          maxAttempts: MAX_SAVE_ATTEMPTS,
          error,
        });
      }
    });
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
          // oxlint-disable-next-line architecture/logic-signal -- Background Logic: no UI page closes, so sync error persistence failures are always reported.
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
