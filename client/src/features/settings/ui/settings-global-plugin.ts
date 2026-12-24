import { Effect, Exit } from "effect";
import { cacheRead, runCacheRead } from "@/features/core/utils/cache-read";
import { TaskQueue } from "@/features/core/utils/tasks";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import type { ShortcutActionId } from "@app/common/features/users/types";
import type { KeyboardShortcut } from "@app/common/features/users/types";
import type { ExtGlobalUIState } from "@/features/global-ui-state/types";
import { createReader } from "@/features/core/logic/global-reader";
import type {
  AiProviderConnectionSummary,
  AiRuntimeConnection,
} from "@app/common/features/ai-runtime/types";
import {
  applyAiProviderConnectionSummaries,
  getAiRuntimeConnectionSummaries,
  upsertAiProviderConnectionSummary,
  withAiProviderConnectionSummaries,
} from "../utils/ai-provider-connection-summaries";
import { SETTINGS_CONFIG } from "@app/common/features/users/types";
import type {
  FeatureFlagsConfig,
  SidebarModeLocalConfig,
  UserSettings,
} from "@app/common/features/users/types";
import { LogicPlugin } from "@app/common/features/core/logic/logic-plugin";
import {
  listenToAiProviderConnectionChanges,
  listenToUserSettingsChanges,
} from "../utils/settings-background-listeners";
import { backfillSettings } from "../utils/settings-backfill";
import {
  getSettingsFromChangedEvent,
  getSettingsFromUserProfile,
} from "../utils/incoming-user-settings";
import {
  mergeStoredSettingConfig,
  patchStoredHighlightColorsConfig,
  replaceStoredFeatureFlagConfig,
} from "../utils/settings-stored-config-patches";
import {
  saveSettingsChangeEffect,
  type SettingsChange,
} from "../utils/settings-account-save";
import {
  loadMissingProviderRuntimeModelsEffect,
  loadXSyncStatus,
  showLoadedSettingsEffect,
} from "../utils/settings-plugin-load-operations";
import type { SettingsGlobalLogicPluginState, SettingsReader } from "../types";
import type { SettingsGlobalLogicPluginDependencies } from "../ui/settings-global-plugin-types";
import {
  rebindSettingsShortcuts,
  unbindSettingsShortcuts,
} from "../utils/settings-shortcut-bindings";

export type { SettingsGlobalLogicPluginState } from "../types";

export class SettingsGlobalPlugin extends LogicPlugin<
  SettingsGlobalLogicPluginDependencies,
  SettingsGlobalLogicPluginState
> {
  readonly reader: SettingsReader = createReader(this);

  private shortcutsAllowedForPage = false;
  private readonly mutationQueue = new TaskQueue();
  /** The account that owns `state.settings`, also while another one signs in. */
  private settingsUserId: string | undefined;
  /** The result of a save that ended after the plugin closed. */
  private savedAfterClose: UserSettings | undefined;
  private settingsRefreshAttempt = 0;
  private aiProviderConnectionsRevision = 0;
  applyViewerBridgeSnapshot(
    update: Partial<SettingsGlobalLogicPluginState>,
  ): void {
    if (update.settings) {
      this.settingsUserId = this.deps.getUser()?.id;
      this.savedAfterClose = undefined;
    }
    this.setState(update);
  }
  constructor(deps: SettingsGlobalLogicPluginDependencies) {
    super({
      deps,
      initialState: {
        settings: undefined,
        settingsLoadState: "pristine",
        settingsLoadError: null,
        aiProviderConnectionsLoadState: "pristine",
        aiProviderConnectionsLoadError: null,
        settingsMutationState: "pristine",
        settingsMutationError: null,
      },
    });
  }
  private unsubscribeSettingsListener: (() => void) | null = null;
  private unsubscribeAiExecutionsListener: (() => void) | null = null;

  private readonly xSyncRead = new LatestRequest(() => this.signal);

  loadXSyncStatus(): Promise<void> {
    return loadXSyncStatus({
      deps: this.deps,
      signal: this.xSyncRead.start(),
      setState: (update) => this.setState(update),
    });
  }

  async loadSettings(): Promise<void> {
    const run = runCacheRead(this.loadSettingsEffect());
    this.activeLoadSettingsPromise = run;
    try {
      await run;
    } finally {
      if (this.activeLoadSettingsPromise === run) {
        this.activeLoadSettingsPromise = null;
      }
    }
  }
  private loadSettingsEffect(): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const signal = this.signal;
      if (signal.aborted) return;
      const shouldRefreshImmediately = this.deferredSettingsRefreshRequested;
      this.deferredSettingsRefreshRequested = false;
      this.releaseSettingsBindings();
      const user = this.deps.getUser() ?? null;
      this.setState({
        settingsLoadState: "running",
        settingsLoadError: null,
        aiProviderConnectionsLoadState: !user
          ? "success"
          : user.settings && !shouldRefreshImmediately
            ? "pristine"
            : "running",
        aiProviderConnectionsLoadError: null,
      });
      if (user) {
        this.unsubscribeSettingsListener = listenToUserSettingsChanges({
          deps: this.deps,
          onSettingsChanged: (eventSettings) => {
            const { backfilledSettings, settings } =
              getSettingsFromChangedEvent(
                eventSettings,
                this.getSettingsOf(this.deps.getUser()?.id),
              );
            this.rebindShortcutsForNextState(backfilledSettings);
            this.syncParentUserSettings(settings);
            this.settingsUserId = this.deps.getUser()?.id;
            this.setState({ settings });
          },
        });
        this.unsubscribeAiExecutionsListener =
          listenToAiProviderConnectionChanges({
            deps: this.deps,
            onConnectionChanged: (connection) => {
              this.aiProviderConnectionsRevision++;
              this.upsertAiProviderConnection(connection);
              void this.refreshSettingsAfterConnectionChange();
            },
            onConnectionDeleted: (connectionId) => {
              this.aiProviderConnectionsRevision++;
              this.removeAiProviderConnection(connectionId);
              void this.refreshSettingsAfterConnectionChange();
            },
          });
      }
      const settingsRefreshAttempt = ++this.settingsRefreshAttempt;
      this.deferredSettingsRefresh = null;
      // Settings in the profile (boot bundle or cache) are enough to render.
      // The refresh, which adds the live AI provider connections, waits
      // until an AI surface asks for it in refreshDeferredSettings.
      if (user?.settings) {
        this.deferredSettingsRefresh = shouldRefreshImmediately
          ? {
              attempt: settingsRefreshAttempt,
              promise: this.runSettingsRefresh(settingsRefreshAttempt),
            }
          : { attempt: settingsRefreshAttempt };
      }
      // Without profile settings the read below needs the refresh anyway;
      // starting it first lets getSettings share the same request.
      if (user && !user.settings) {
        this.deferredSettingsRefresh = {
          attempt: settingsRefreshAttempt,
          promise: this.runSettingsRefresh(settingsRefreshAttempt),
        };
      }
      yield* showLoadedSettingsEffect({
        deps: this.deps,
        user,
        signal,
        // For example after an account change.
        isReplaced: () =>
          settingsRefreshAttempt !== this.settingsRefreshAttempt,
        showSettings: (settings) => this.syncFromUserProfile(user, settings),
        setState: (update) => this.setState(update),
      });
    });
  }
  /**
   * Runs the settings refresh that loadSettings deferred, once per load.
   * AI surfaces call it before they read the AI provider connections.
   */
  async refreshDeferredSettings(): Promise<void> {
    const signal = this.signal;
    this.deferredSettingsRefreshRequested = true;
    const activeLoad = this.activeLoadSettingsPromise;
    if (activeLoad) {
      await activeLoad.catch(() => undefined);
      if (signal.aborted) return;
    }
    const deferred = this.deferredSettingsRefresh;
    if (!deferred || deferred.attempt !== this.settingsRefreshAttempt) {
      return;
    }
    this.deferredSettingsRefreshRequested = false;
    if (!deferred.promise) {
      this.setState({
        aiProviderConnectionsLoadState: "running",
        aiProviderConnectionsLoadError: null,
      });
      deferred.promise = this.runSettingsRefresh(deferred.attempt);
    }
    await deferred.promise;
  }
  private runSettingsRefresh(settingsRefreshAttempt: number): Promise<void> {
    return runCacheRead(this.refreshSettingsEffect(settingsRefreshAttempt));
  }
  private refreshSettingsEffect(
    settingsRefreshAttempt: number,
  ): Effect.Effect<void> {
    return Effect.suspend(() => {
      const signal = this.signal;
      const userId = this.deps.getUser()?.id;
      const connectionsRevision = this.aiProviderConnectionsRevision;
      const isReplaced = () =>
        signal.aborted ||
        settingsRefreshAttempt !== this.settingsRefreshAttempt ||
        this.deps.getUser()?.id !== userId;
      return cacheRead(() => this.deps.settings.refreshSettings()).pipe(
        Effect.flatMap((refreshed) =>
          cacheRead(async () => {
            if (isReplaced()) return;
            const settings =
              connectionsRevision === this.aiProviderConnectionsRevision
                ? refreshed
                : applyAiProviderConnectionSummaries(
                    refreshed,
                    getAiRuntimeConnectionSummaries(this.state.settings),
                  );
            await this.syncFromUserProfile(
              this.deps.getUser() ?? null,
              settings,
            );
            if (isReplaced()) return;
            this.setState({
              aiProviderConnectionsLoadState: "success",
              aiProviderConnectionsLoadError: null,
            });
          }),
        ),
        Effect.catch((error) =>
          Effect.sync(() => {
            if (!isReplaced()) {
              this.failSettingsRefresh(settingsRefreshAttempt, error);
            }
          }),
        ),
      );
    });
  }
  private failSettingsRefresh(
    settingsRefreshAttempt: number,
    error: unknown,
  ): void {
    if (this.deferredSettingsRefresh?.attempt === settingsRefreshAttempt) {
      this.deferredSettingsRefresh.promise = undefined;
    }
    this.setState({
      aiProviderConnectionsLoadState: "error",
      aiProviderConnectionsLoadError:
        error instanceof Error ? error.message : String(error),
    });
    this.deps.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: {
        context: "refresh-user-settings-ai-provider-connections",
        errorClass: "yellow",
      },
    });
  }
  private deferredSettingsRefreshRequested = false;
  private activeLoadSettingsPromise: Promise<void> | null = null;
  private deferredSettingsRefresh: {
    attempt: number;
    promise?: Promise<void>;
  } | null = null;
  protected async onCleanup(): Promise<void> {
    this.deferredSettingsRefreshRequested = false;
    this.activeLoadSettingsPromise = null;
    this.releaseSettingsBindings();
  }
  private releaseSettingsBindings(): void {
    this.unsubscribeSettingsListener?.();
    this.unsubscribeSettingsListener = null;
    this.unsubscribeAiExecutionsListener?.();
    this.unsubscribeAiExecutionsListener = null;
    this.settingsRefreshAttempt++;
    this.aiProviderConnectionsRevision = 0;
    unbindSettingsShortcuts(this.deps.keyboardShortcuts, this.state.settings);
    this.shortcutsAllowedForPage = false;
  }
  async syncFromUserProfile(
    user: ExtGlobalUIState["user"] | null,
    fetchedSettings?: UserSettings | null,
  ): Promise<void> {
    if (this.signal.aborted) return;
    const settingsWithCurrentAiProviderConnections = getSettingsFromUserProfile(
      {
        user,
        fetchedSettings,
        currentSettings: this.getSettingsOf(user?.id),
      },
    );
    try {
      this.rebindShortcutsForNextState(
        settingsWithCurrentAiProviderConnections,
      );
    } catch (error) {
      this.deps.logger.warn("Failed to rebind keyboard shortcuts", {
        error,
      });
    }
    this.settingsUserId = user?.id;
    this.setState({
      settings: settingsWithCurrentAiProviderConnections,
      settingsLoadState: "success",
      settingsLoadError: null,
    });
    if (user && this.deps.getUser()?.id === user.id) {
      this.deps.updateUserSettings(settingsWithCurrentAiProviderConnections);
    }
  }
  private upsertAiProviderConnection(connection: AiRuntimeConnection): void {
    if (connection.status === "revoked") {
      this.removeAiProviderConnection(connection.id);
      return;
    }
    this.setAiRuntimeConnectionSummaries(
      upsertAiProviderConnectionSummary(
        getAiRuntimeConnectionSummaries(this.state.settings),
        connection,
      ),
    );
  }
  private removeAiProviderConnection(connectionId: string): void {
    this.setAiRuntimeConnectionSummaries(
      getAiRuntimeConnectionSummaries(this.state.settings).filter(
        (connection) => connection.id !== connectionId,
      ),
    );
  }
  private async refreshSettingsAfterConnectionChange(): Promise<void> {
    try {
      await this.deps.settings.refreshSettings({
        afterPending: true,
      });
    } catch (error) {
      // oxlint-disable-next-line architecture/logic-signal -- diagnostic log: a failed cache refresh is logged also when the page has closed.
      this.deps.logger.error(
        "Failed to cache updated AI provider connections",
        { error },
      );
    }
  }
  private setAiRuntimeConnectionSummaries(
    connections: AiProviderConnectionSummary[],
  ): void {
    const settings = this.getSettingsOf(this.deps.getUser()?.id);
    const nextSettings =
      settings && withAiProviderConnectionSummaries(settings, connections);
    if (!nextSettings) {
      return;
    }
    this.deps.updateUserSettings(nextSettings);
    this.setState({
      settings: nextSettings,
      aiProviderConnectionsLoadState: "success",
      aiProviderConnectionsLoadError: null,
    });
  }
  private syncParentUserSettings(settings: UserSettings): void {
    const currentUser = this.deps.getUser();
    if (!currentUser) {
      return;
    }
    this.deps.updateUserSettings(settings);
  }
  /** The state keeps the settings of the previous account until a new load. */
  getSettingsOf(userId: string | undefined): UserSettings | undefined {
    return this.settingsUserId === userId ? this.state.settings : undefined;
  }
  /**
   * Saves one change at a time. A started save finishes for the account that
   * asked for it, also after the plugin closes. The next account gets neither
   * a queued change nor the result: the error system gets one report.
   */
  private enqueueMutation(change: SettingsChange): Promise<void> {
    const userId = this.deps.getUser()?.id;
    return this.mutationQueue.run(() =>
      runCacheRead(this.runMutationEffect(change, userId)),
    );
  }
  private runMutationEffect(
    change: SettingsChange,
    userId: string | undefined,
  ): Effect.Effect<void, unknown> {
    return Effect.suspend(() => {
      const save = saveSettingsChangeEffect({
        deps: this.deps,
        userId,
        change,
        getShownSettings: () => {
          const shown = this.getSettingsOf(userId);
          if (!this.signal.aborted || userId === undefined) return shown;
          // A closed plugin ignores state changes, so its settings can be
          // old. The page helper cannot read the stored ones.
          if (!this.deps.pageHelperMode) return undefined;
          return shown && (this.savedAfterClose ?? shown);
        },
        showSavedSettings: (saved, colorsChanged) =>
          this.showSavedSettings(saved, colorsChanged),
      });
      // Rule W: a queued write must finish after cleanup.
      if (this.signal.aborted) return save;
      let result: Exit.Exit<void, unknown> = Exit.void;
      return Effect.promise(() =>
        this.executeTask("settingsMutation", () =>
          save.pipe(
            Effect.onExit((exit) =>
              Effect.sync(() => {
                result = exit;
              }),
            ),
            Effect.uninterruptible,
          ),
        ),
      ).pipe(Effect.flatMap(() => result));
    });
  }
  private showSavedSettings(
    savedSettings: UserSettings,
    colorsChanged: boolean,
  ): void {
    const nextState = backfillSettings(savedSettings);
    this.rebindShortcutsForNextState(nextState);
    this.settingsUserId = this.deps.getUser()?.id;
    if (this.signal.aborted) this.savedAfterClose = nextState;
    this.setState({
      settings: nextState,
    });
    this.syncParentUserSettings(savedSettings);
    // The page highlights must match the saved colors also when the plugin
    // has closed during the save.
    if (colorsChanged) this.announceHighlightColors();
  }
  private announceHighlightColors(): void {
    this.deps.events.emitDetached({
      type: "highlightColorSettingChange",
    });
  }
  async updateSettingConfig(
    settingId: string,
    config: Partial<Record<string, unknown>>,
  ): Promise<void> {
    await this.enqueueMutation((settings) =>
      mergeStoredSettingConfig(settings, settingId, config),
    );
  }
  loadMissingProviderRuntimeModels(): Promise<void> {
    const userId = this.deps.getUser()?.id;
    return runCacheRead(
      loadMissingProviderRuntimeModelsEffect({
        deps: this.deps,
        signal: this.signal,
        getSettings: () => this.getSettingsOf(userId),
        updateSettingConfig: (settingId, config) =>
          this.updateSettingConfig(settingId, config),
      }),
    );
  }
  async updateFeatureFlagConfig(config: FeatureFlagsConfig): Promise<void> {
    await this.enqueueMutation((settings) =>
      replaceStoredFeatureFlagConfig(settings, config),
    );
  }
  async updateShortcutActionConfig(
    actionId: ShortcutActionId,
    config: {
      enabled: boolean;
      shortcut: KeyboardShortcut;
    },
  ): Promise<void> {
    await this.updateSettingConfig(actionId, config);
  }
  refreshShortcutBindings(): void {
    if (!this.state.settings) {
      return;
    }
    this.rebindShortcutsForNextState(this.state.settings);
  }
  private rebindShortcutsForNextState(nextState: UserSettings) {
    const prevState = this.state?.settings;
    this.shortcutsAllowedForPage = rebindSettingsShortcuts({
      deps: this.deps,
      prevState,
      prevShortcutsAllowed: prevState ? this.shortcutsAllowedForPage : false,
      nextState,
      getSettings: () => this.state.settings,
    });
  }
  async updateHighlightColorsConfig(config: {
    defaultColor?: number;
    colorId?: string;
    colorValue?: string;
  }): Promise<void> {
    await this.enqueueMutation((settings) =>
      patchStoredHighlightColorsConfig(settings, config),
    );
  }
  updateSidebarModeLocalConfig(
    config: Partial<SidebarModeLocalConfig>,
  ): Promise<void> {
    return this.saveStoredSettingConfig("sidebarMode", config);
  }
  updateSidebarTriggerPosition(position: "top" | "bottom"): Promise<void> {
    return this.saveStoredSettingConfig("sidebarTrigger", { position });
  }
  updateSidebarTriggerSize(size: "small" | "medium" | "large"): Promise<void> {
    return this.saveStoredSettingConfig("sidebarTrigger", { size });
  }
  updateHighlightDefaultColorLocal(defaultColor: number): Promise<void> {
    return this.saveStoredSettingConfig(SETTINGS_CONFIG.highlightColors.id, {
      defaultColor,
    });
  }
  private async saveStoredSettingConfig(
    settingId: string,
    config: Partial<Record<string, unknown>>,
  ): Promise<void> {
    await this.enqueueMutation(
      (settings) =>
        settings && mergeStoredSettingConfig(settings, settingId, config),
    );
  }
}
