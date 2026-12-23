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
  withHighlightColorValue,
} from "../utils/settings-stored-config-patches";
import {
  loadMissingProviderRuntimeModels,
  loadXSyncStatus,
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
  private mutationQueue: Promise<void> = Promise.resolve();
  private settingsRefreshAttempt = 0;
  private aiProviderConnectionsRevision = 0;
  applyViewerBridgeSnapshot(
    update: Partial<SettingsGlobalLogicPluginState>,
  ): void {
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
    const run = this.runLoadSettings();
    this.activeLoadSettingsPromise = run;
    try {
      await run;
    } finally {
      if (this.activeLoadSettingsPromise === run) {
        this.activeLoadSettingsPromise = null;
      }
    }
  }
  private async runLoadSettings(): Promise<void> {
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
          const { backfilledSettings, settings } = getSettingsFromChangedEvent(
            eventSettings,
            this.state.settings,
          );
          this.rebindShortcutsForNextState(backfilledSettings);
          this.syncParentUserSettings(settings);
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
    try {
      const settings =
        user && !user.settings ? await this.deps.settings.getSettings() : null;
      // A later load replaced this one, for example after an account change.
      if (
        signal.aborted ||
        settingsRefreshAttempt !== this.settingsRefreshAttempt
      ) {
        return;
      }
      await this.syncFromUserProfile(
        user,
        user?.settings ? undefined : settings,
      );
    } catch (error) {
      if (settingsRefreshAttempt !== this.settingsRefreshAttempt) return;
      if (!signal.aborted) {
        this.setState({
          settingsLoadState: "error",
          settingsLoadError:
            error instanceof Error ? error.message : String(error),
        });
      }
      throw error;
    }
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
    return this.startSettingsRefresh(settingsRefreshAttempt).catch(
      (error: unknown) => {
        if (
          this.signal.aborted ||
          settingsRefreshAttempt !== this.settingsRefreshAttempt
        ) {
          return;
        }
        this.failSettingsRefresh(settingsRefreshAttempt, error);
      },
    );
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
  private async startSettingsRefresh(
    settingsRefreshAttempt: number,
  ): Promise<void> {
    const aiProviderConnectionsRevision = this.aiProviderConnectionsRevision;
    const result = await this.deps.settings.refreshSettings().then(
      (settings) => ({
        status: "success" as const,
        settings,
      }),
      (error: unknown) => ({
        status: "error" as const,
        error,
      }),
    );
    if (
      this.signal.aborted ||
      settingsRefreshAttempt !== this.settingsRefreshAttempt
    ) {
      return;
    }
    if (result.status === "error") {
      this.failSettingsRefresh(settingsRefreshAttempt, result.error);
      return;
    }
    const settings =
      aiProviderConnectionsRevision === this.aiProviderConnectionsRevision
        ? result.settings
        : applyAiProviderConnectionSummaries(
            result.settings,
            getAiRuntimeConnectionSummaries(this.state.settings),
          );
    await this.syncFromUserProfile(this.deps.getUser() ?? null, settings);
    if (settingsRefreshAttempt === this.settingsRefreshAttempt) {
      this.setState({
        aiProviderConnectionsLoadState: "success",
        aiProviderConnectionsLoadError: null,
      });
    }
  }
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
      { user, fetchedSettings, currentSettings: this.state.settings },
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
    this.setState({
      settings: settingsWithCurrentAiProviderConnections,
      settingsLoadState: "success",
      settingsLoadError: null,
    });
    if (user) {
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
    const settings = this.state.settings;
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
  private enqueueMutation<T>(mutation: () => Promise<T>): Promise<T> {
    const trackedMutation = async (): Promise<T> => {
      // Rule W: a queued write must finish after cleanup.
      if (this.signal.aborted) return mutation();
      let result!: T;
      let failure:
        | {
            error: unknown;
          }
        | undefined;
      await this.executeTask("settingsMutation", async () => {
        try {
          result = await mutation();
        } catch (error) {
          failure = {
            error,
          };
          throw error;
        }
      });
      if (failure) throw failure.error;
      return result;
    };
    const runMutation = this.mutationQueue.then(
      trackedMutation,
      trackedMutation,
    );
    this.mutationQueue = runMutation.then(
      () => undefined,
      () => undefined,
    );
    return runMutation;
  }
  updateSettings = async (settings: UserSettings) => {
    // TODO: Only checks reference equality - check values instead
    const hasHighlightColorsChanged =
      this.state.settings?.highlightColors?.config.colors !==
      settings.highlightColors?.config.colors;
    const persistedSettings = await this.deps.settings.updateSettings(settings);
    const nextState = backfillSettings(persistedSettings);
    this.rebindShortcutsForNextState(nextState);
    this.setState({
      settings: nextState,
    });
    this.syncParentUserSettings(persistedSettings);
    if (hasHighlightColorsChanged) {
      // oxlint-disable-next-line architecture/logic-signal -- Rule W: the page highlights must match the saved colors also when the plugin has closed during the save.
      this.deps.events.emitDetached({
        type: "highlightColorSettingChange",
      });
    }
  };
  async updateSettingConfig(
    settingId: string,
    config: Partial<Record<string, unknown>>,
  ): Promise<void> {
    await this.enqueueMutation(async () => {
      const currentState = this.state;
      const updated = await mergeStoredSettingConfig(
        currentState.settings,
        settingId,
        config,
      );
      await this.updateSettings(updated);
    });
  }
  async loadMissingProviderRuntimeModels(): Promise<void> {
    await loadMissingProviderRuntimeModels({
      deps: this.deps,
      signal: this.signal,
      getSettings: () => this.state.settings,
      updateSettingConfig: (settingId, config) =>
        this.updateSettingConfig(settingId, config),
    });
  }
  async updateFeatureFlagConfig(config: FeatureFlagsConfig): Promise<void> {
    await this.enqueueMutation(async () => {
      const currentState = this.state;
      const updated = await replaceStoredFeatureFlagConfig(
        currentState.settings,
        config,
      );
      await this.updateSettings(updated);
    });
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
    await this.enqueueMutation(async () => {
      const currentState = this.state;
      if (!currentState) {
        return;
      }
      const updated = await patchStoredHighlightColorsConfig(
        currentState.settings,
        config,
      );
      await this.updateSettings(updated);
    });
  }
  updateHighlightColorLocally(colorId: string, value: string): void {
    const { settings } = this.state;
    if (!settings) {
      return;
    }
    const nextSettings = withHighlightColorValue(settings, colorId, value);
    if (nextSettings) {
      this.setState({ settings: nextSettings });
      this.deps.events.emitDetached({
        type: "highlightColorSettingChange",
      });
    }
  }
  async persistCurrentSettings(): Promise<void> {
    await this.enqueueMutation(async () => {
      const { settings } = this.state;
      if (!settings) {
        return;
      }
      await this.updateSettings(settings);
    });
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
    await this.enqueueMutation(async () => {
      const { settings } = this.state;
      if (!settings) {
        return;
      }
      const updated = await mergeStoredSettingConfig(
        settings,
        settingId,
        config,
      );
      await this.updateSettings(updated);
    });
  }
}
