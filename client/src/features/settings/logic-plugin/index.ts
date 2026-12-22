import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import type { ShortcutActionId } from "@app/common/features/users/types";
import type { KeyboardShortcut } from "@app/common/features/users/types";
import type { ExtGlobalUIState } from "@/features/global-ui-state/ui/base-logic";
import type { SettingsBackgroundRemoteInterface } from "@/features/settings/logic/types";
import type { BackgroundModuleRemoteInterfaces } from "@/background-worker/types";
import { createReader } from "@/features/core/logic/global-reader";
import type { AiExecutionsBackgroundRemoteInterface } from "@/features/ai-runtime/logic/types";
import type { RpcEvent } from "@/features/web-extension-rpc/types";
import type { KeyboardShortcutsServiceInterface } from "@/features/keyboard-shortcuts/types";
import type { BrowserLocationServiceInterface } from "../services/types";
import type {
  AiProviderConnectionSummary,
  AiRuntimeConnection,
} from "@app/common/features/ai-runtime";
import {
  isOpenRouterKeyStatusConnection,
  sanitizeUserSettingsForProfileCache,
} from "@app/common/features/users/settings-storage";
import { SETTINGS_CONFIG } from "@app/common/features/users/types";
import type {
  FeatureFlagsConfig,
  SidebarModeLocalConfig,
  UserSettings,
} from "@app/common/features/users/types";
import { LogicPlugin } from "@app/common/features/core/logic/logic-plugin";
import { serializeFeatureFlagSettingsConfig } from "@app/common/features/feature-flags";
import type { ExtUIEvent } from "@/ui-scripts/types";
import type { SettingsBackgroundEvent } from "@/features/settings/logic/types";
import type { AiExecutionsBackgroundEvent } from "@/features/ai-runtime/logic/types";
import { postMobileHotkeyDiagnostic } from "@/features/mobile-browser/ui/hotkey-diagnostics";
import {
  backfillSettings,
  buildSettingsConfig,
  buildSettingsFromStorageConfig,
} from "../utils/settings-backfill";
import type { SettingsGlobalLogicPluginState, SettingsReader } from "../types";

export type {
  SettingsGlobalLogicPluginState,
  XSyncSettingsStatus,
} from "../types";

type SettingsPluginEvent = Extract<
  ExtUIEvent,
  | {
      type: "highlightColorSettingChange";
    }
  | {
      type: "shortcutTriggered";
    }
>;
export interface SettingsGlobalLogicPluginDependencies {
  logger: LoggerServiceInterface;
  getUser(): ExtGlobalUIState["user"];
  updateUserSettings(settings: UserSettings): void;
  auth: Pick<BackgroundModuleRemoteInterfaces["auth"], "getCurrentAuthUser">;
  errorHandling: Pick<
    BackgroundModuleRemoteInterfaces["errorHandling"],
    "events"
  >;
  settings: Pick<
    SettingsBackgroundRemoteInterface,
    | "events"
    | "getSettings"
    | "manageXSync"
    | "refreshSettings"
    | "updateSettings"
  >;
  aiExecutions: Pick<
    AiExecutionsBackgroundRemoteInterface,
    "events" | "listConnectionModels"
  >;
  keyboardShortcuts: Pick<
    KeyboardShortcutsServiceInterface,
    "bindShortcut" | "unbindShortcut"
  >;
  browserLocation: BrowserLocationServiceInterface;
  events: {
    emitDetached(event: SettingsPluginEvent): void;
  };
  isPageReadyForStorageOps(): boolean;
}
export class SettingsGlobalLogicPlugin extends LogicPlugin<
  SettingsGlobalLogicPluginDependencies,
  SettingsGlobalLogicPluginState
> {
  readonly reader: SettingsReader = createReader(this);

  private shortcutsAllowedForPage = false;
  private mutationQueue: Promise<void> = Promise.resolve();
  private settingsRefreshAttempt = 0;
  private aiProviderConnectionsRevision = 0;
  private getShortcutBindingOptions(actionId: ShortcutActionId) {
    if (
      actionId !== "search" &&
      actionId !== "askAi" &&
      actionId !== "savePage" &&
      actionId !== "toggleAudioRecording"
    ) {
      return undefined;
    }
    return {
      allowShiftModifier: true,
      ...(actionId === "toggleAudioRecording"
        ? {
            allowInsideEditor: true,
            preferFocusedEditorVoiceInput: true,
          }
        : {}),
    };
  }
  applyViewerBridgeSnapshot(
    update: Partial<SettingsGlobalLogicPluginState>,
  ): void {
    this.setState(update);
  }
  constructor(
    private readonly dependencies: SettingsGlobalLogicPluginDependencies,
  ) {
    super({
      deps: dependencies,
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

  async loadXSyncStatus(): Promise<void> {
    const signal = this.signal;
    try {
      const user = await this.dependencies.auth.getCurrentAuthUser();
      if (signal.aborted) return;
      if (!user) {
        this.setState({ xSyncStatus: { state: "signed-out" } });
        return;
      }

      const { status } = await this.dependencies.settings.manageXSync({
        action: "status",
      });
      if (signal.aborted) return;

      this.setState({
        xSyncStatus: { state: "loaded", userId: user.uid, status },
      });
    } catch (error) {
      if (signal.aborted) return;

      this.dependencies.errorHandling.events.emitDetached({
        type: "captureError",
        error,
        options: {
          context: "load-x-sync-status-on-x-page",
          errorClass: "yellow",
        },
      });
      this.setState({ xSyncStatus: { state: "error" } });
    }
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
    const user = this.dependencies.getUser() ?? null;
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
      this.unsubscribeSettingsListener =
        this.dependencies.settings.events.listen(
          async (rpcEvent: SettingsBackgroundEvent | RpcEvent) => {
            const event = (
              rpcEvent.type === "RPC_EVENT" ? rpcEvent.args[0] : rpcEvent
            ) as SettingsBackgroundEvent;
            if (
              event.type === "settingsChanged" &&
              event.userId === this.dependencies.getUser()?.id
            ) {
              const incomingRuntimeConnections =
                event.settings.aiChat.config.aiProviderConnections.filter(
                  (connection) => !isOpenRouterKeyStatusConnection(connection),
                );
              const nextState = backfillSettings(event.settings);
              const currentRuntimeConnections =
                this.getCurrentAiRuntimeConnectionSummaries();
              const settingsWithAiProviderConnections =
                this.applyAiProviderConnectionSummaries(
                  nextState,
                  incomingRuntimeConnections.length > 0
                    ? incomingRuntimeConnections
                    : currentRuntimeConnections,
                );
              this.rebindShortcutsForNextState(nextState);
              this.syncParentUserSettings(settingsWithAiProviderConnections);
              this.setState({
                settings: settingsWithAiProviderConnections,
              });
            }
          },
        );
      this.unsubscribeAiExecutionsListener =
        this.dependencies.aiExecutions.events.listen(
          (rpcEvent: AiExecutionsBackgroundEvent | RpcEvent) => {
            const event = (
              rpcEvent.type === "RPC_EVENT" ? rpcEvent.args[0] : rpcEvent
            ) as AiExecutionsBackgroundEvent;
            if (event.type === "connectionChanged") {
              this.aiProviderConnectionsRevision++;
              this.upsertAiProviderConnection(event.connection);
              void this.refreshSettingsAfterConnectionChange();
            } else if (event.type === "connectionDeleted") {
              this.aiProviderConnectionsRevision++;
              this.removeAiProviderConnection(event.connectionId);
              void this.refreshSettingsAfterConnectionChange();
            }
          },
        );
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
        user && !user.settings
          ? await this.dependencies.settings.getSettings()
          : null;
      if (signal.aborted) return;
      await this.syncFromUserProfile(
        user,
        user?.settings ? undefined : settings,
      );
    } catch (error) {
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
        if (this.deferredSettingsRefresh?.attempt === settingsRefreshAttempt) {
          this.deferredSettingsRefresh.promise = undefined;
        }
        this.setState({
          aiProviderConnectionsLoadState: "error",
          aiProviderConnectionsLoadError:
            error instanceof Error ? error.message : String(error),
        });
        this.captureSettingsRefreshError(error);
      },
    );
  }
  private captureSettingsRefreshError(error: unknown): void {
    this.dependencies.errorHandling.events.emitDetached({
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
    const result = await this.dependencies.settings.refreshSettings().then(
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
      if (this.deferredSettingsRefresh?.attempt === settingsRefreshAttempt) {
        this.deferredSettingsRefresh.promise = undefined;
      }
      this.setState({
        aiProviderConnectionsLoadState: "error",
        aiProviderConnectionsLoadError:
          result.error instanceof Error
            ? result.error.message
            : String(result.error),
      });
      this.captureSettingsRefreshError(result.error);
      return;
    }
    const settings =
      aiProviderConnectionsRevision === this.aiProviderConnectionsRevision
        ? result.settings
        : this.applyAiProviderConnectionSummaries(
            result.settings,
            this.getCurrentAiRuntimeConnectionSummaries(),
          );
    await this.syncFromUserProfile(
      this.dependencies.getUser() ?? null,
      settings,
    );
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
    const { settings } = this.state;
    const { keyboardShortcuts } = this.dependencies;
    if (settings?.shortcuts?.actions) {
      for (const action of settings.shortcuts.actions) {
        if (action.config.enabled) {
          keyboardShortcuts.unbindShortcut(
            action.config.shortcut,
            this.getShortcutBindingOptions(action.id),
          );
        }
      }
    }
    this.shortcutsAllowedForPage = false;
  }
  async syncFromUserProfile(
    user: ExtGlobalUIState["user"] | null,
    fetchedSettings?: UserSettings | null,
  ): Promise<void> {
    if (this.signal.aborted) return;
    const storedSettings =
      fetchedSettings !== undefined ? fetchedSettings : user?.settings;
    const storedRuntimeConnections =
      storedSettings?.aiChat.config.aiProviderConnections.filter(
        (connection) => !isOpenRouterKeyStatusConnection(connection),
      ) ?? [];
    const sanitizedStoredSettings = storedSettings
      ? sanitizeUserSettingsForProfileCache(storedSettings)
      : storedSettings;
    const nextSettings = user
      ? backfillSettings(sanitizedStoredSettings)
      : backfillSettings(undefined);
    const currentRuntimeConnections =
      this.getCurrentAiRuntimeConnectionSummaries();
    const settingsWithCurrentAiProviderConnections = !user
      ? nextSettings
      : this.applyAiProviderConnectionSummaries(
          nextSettings,
          fetchedSettings !== undefined
            ? storedRuntimeConnections
            : currentRuntimeConnections.length > 0
              ? currentRuntimeConnections
              : storedRuntimeConnections,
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
      this.dependencies.updateUserSettings(
        settingsWithCurrentAiProviderConnections,
      );
    }
  }
  private getCurrentAiRuntimeConnectionSummaries(): AiProviderConnectionSummary[] {
    return (
      this.state.settings?.aiChat.config.aiProviderConnections.filter(
        (connection) => !isOpenRouterKeyStatusConnection(connection),
      ) ?? []
    );
  }
  private applyAiProviderConnectionSummaries(
    settings: UserSettings,
    connections: AiProviderConnectionSummary[],
  ): UserSettings {
    return {
      ...settings,
      aiChat: {
        ...settings.aiChat,
        config: {
          ...settings.aiChat.config,
          aiProviderConnections: [
            ...connections,
            ...settings.aiChat.config.aiProviderConnections.filter(
              (connection) => isOpenRouterKeyStatusConnection(connection),
            ),
          ],
        },
      },
    };
  }
  private summarizeAiProviderConnection(
    connection: AiRuntimeConnection,
  ): AiProviderConnectionSummary {
    return {
      id: connection.id,
      provider: connection.provider,
      authMode: connection.authMode,
      status: connection.status,
    };
  }
  private upsertAiProviderConnection(connection: AiRuntimeConnection): void {
    if (connection.status === "revoked") {
      this.removeAiProviderConnection(connection.id);
      return;
    }
    const summary = this.summarizeAiProviderConnection(connection);
    const currentConnections = this.getCurrentAiRuntimeConnectionSummaries();
    const existingIndex = currentConnections.findIndex(
      (existing) => existing.id === connection.id,
    );
    const nextConnections = [...currentConnections];
    if (existingIndex === -1) {
      nextConnections.unshift(summary);
    } else {
      nextConnections[existingIndex] = summary;
    }
    this.setAiRuntimeConnectionSummaries(nextConnections);
  }
  private removeAiProviderConnection(connectionId: string): void {
    this.setAiRuntimeConnectionSummaries(
      this.getCurrentAiRuntimeConnectionSummaries().filter(
        (connection) => connection.id !== connectionId,
      ),
    );
  }
  private async refreshSettingsAfterConnectionChange(): Promise<void> {
    try {
      await this.dependencies.settings.refreshSettings({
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
    if (!settings) {
      return;
    }
    const currentConnections = this.getCurrentAiRuntimeConnectionSummaries();
    const hasChanged =
      currentConnections.length !== connections.length ||
      currentConnections.some((current, index) => {
        const next = connections[index];
        return (
          !next ||
          current.id !== next.id ||
          current.provider !== next.provider ||
          current.authMode !== next.authMode ||
          current.status !== next.status
        );
      });
    if (!hasChanged) {
      return;
    }
    const nextSettings = this.applyAiProviderConnectionSummaries(
      settings,
      connections,
    );
    this.dependencies.updateUserSettings(nextSettings);
    this.setState({
      settings: nextSettings,
      aiProviderConnectionsLoadState: "success",
      aiProviderConnectionsLoadError: null,
    });
  }
  private syncParentUserSettings(settings: UserSettings): void {
    const currentUser = this.dependencies.getUser();
    if (!currentUser) {
      return;
    }
    this.dependencies.updateUserSettings(settings);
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
    const persistedSettings =
      await this.dependencies.settings.updateSettings(settings);
    const nextState = backfillSettings(persistedSettings);
    this.rebindShortcutsForNextState(nextState);
    this.setState({
      settings: nextState,
    });
    this.syncParentUserSettings(persistedSettings);
    if (hasHighlightColorsChanged) {
      this.dependencies.events.emitDetached({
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
      const storedConfigs = buildSettingsConfig(currentState.settings);
      storedConfigs[settingId] = {
        ...storedConfigs[settingId],
        ...config,
      };
      const updated = await buildSettingsFromStorageConfig(storedConfigs);
      await this.updateSettings(updated);
    });
  }
  /**
   * Loads and syncs model lists for connected accounts other than OpenRouter
   * when the cached list is missing or empty. A later call can reload an
   * empty list. Reports each failure and throws the first to the caller.
   */
  async loadMissingProviderRuntimeModels(): Promise<void> {
    const signal = this.signal;
    const config = this.state.settings?.aiChat.config;
    if (!config) return;
    const missing = config.aiProviderConnections.filter(
      (connection) =>
        connection.provider !== "openrouter" &&
        connection.status === "connected" &&
        !config.providerRuntime.connections[connection.id]?.availableModels
          .length,
    );
    if (missing.length === 0) return;
    const results = await Promise.allSettled(
      missing.map(async (connection) => ({
        connection,
        models: (
          await this.dependencies.aiExecutions.listConnectionModels(
            connection.id,
          )
        ).sort((left, right) => left.name.localeCompare(right.name)),
      })),
    );
    if (signal.aborted) return;
    const connections = {
      ...(this.state.settings?.aiChat.config.providerRuntime.connections ?? {}),
    };
    const errors: unknown[] = [];
    for (const result of results) {
      if (result.status === "rejected") {
        errors.push(result.reason);
        continue;
      }
      const { connection, models } = result.value;
      connections[connection.id] = {
        provider: connection.provider,
        selectedModelId: connections[connection.id]?.selectedModelId ?? null,
        availableModels: models,
        modelsUpdatedAt: Date.now(),
      };
    }
    if (errors.length < results.length) {
      await this.updateSettingConfig(SETTINGS_CONFIG.aiChat.id, {
        providerRuntime: {
          ...this.state.settings?.aiChat.config.providerRuntime,
          connections,
        },
      });
    }
    for (const error of errors) {
      this.dependencies.errorHandling.events.emitDetached({
        type: "captureError",
        error,
        options: {
          context: "load-provider-runtime-models",
          errorClass: "yellow",
        },
      });
    }
    if (errors.length > 0) throw errors[0];
  }
  async updateFeatureFlagConfig(config: FeatureFlagsConfig): Promise<void> {
    await this.enqueueMutation(async () => {
      const currentState = this.state;
      const storedConfigs = buildSettingsConfig(currentState.settings);
      storedConfigs[SETTINGS_CONFIG.featureFlags.id] =
        serializeFeatureFlagSettingsConfig({
          config,
        });
      const updated = await buildSettingsFromStorageConfig(storedConfigs);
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
  private isShortcutsAllowedForPage(settings: UserSettings): boolean {
    if (!settings?.shortcuts?.config?.enabled) {
      return false;
    }
    const blocklist = settings.shortcuts.config.blocklist ?? [];
    const currentUrl = this.dependencies.browserLocation.getCurrentUrl();
    const isPageReady = this.dependencies.isPageReadyForStorageOps();
    return isPageReady && !blocklist.some((item) => currentUrl.includes(item));
  }
  private areShortcutsEqual(
    first: KeyboardShortcut | null,
    second: KeyboardShortcut | null,
  ): boolean {
    if (first == null || second == null) {
      return first === second;
    }
    return first[0] === second[0] && first[1] === second[1];
  }
  private rebindShortcutsForNextState(nextState: UserSettings) {
    const prevState = this.state?.settings;
    const { keyboardShortcuts } = this.dependencies;
    const prevShortcutsAllowed = prevState
      ? this.shortcutsAllowedForPage
      : false;
    const nextShortcutsAllowed = this.isShortcutsAllowedForPage(nextState);
    const prevActions = prevState?.shortcuts?.actions;
    const changes = nextState.shortcuts.actions.flatMap((action) => {
      const previous = prevActions?.find((item) => item.id === action.id);
      const prevShortcut =
        previous?.config.enabled && prevShortcutsAllowed
          ? previous.config.shortcut
          : null;
      const nextShortcut =
        action.config.enabled && nextShortcutsAllowed
          ? action.config.shortcut
          : null;
      return this.areShortcutsEqual(prevShortcut, nextShortcut)
        ? []
        : [{ action, prevShortcut, nextShortcut }];
    });
    for (const { action, prevShortcut } of changes) {
      if (prevShortcut) {
        keyboardShortcuts.unbindShortcut(
          prevShortcut,
          this.getShortcutBindingOptions(action.id),
        );
      }
    }
    for (const { action: nextAction, nextShortcut } of changes) {
      if (nextShortcut) {
        keyboardShortcuts.bindShortcut(
          nextShortcut,
          (event) => {
            if (
              !this.isShortcutsAllowedForPage(this.state.settings ?? nextState)
            ) {
              return;
            }
            // Voice input handles this shortcut in a focused
            // editor; elsewhere it does nothing.
            if (nextAction.id === "toggleAudioRecording") {
              return;
            }
            postMobileHotkeyDiagnostic({
              stage: "shortcut-emitted",
              runtimeId:
                event?.diagnosticTraceId ?? "keyboard-shortcuts:missing-trace",
              traceId: event?.diagnosticTraceId,
              shortcutId: nextAction.id,
              details: {
                shiftKey: event?.shiftKey === true,
              },
            });
            this.dependencies.events.emitDetached({
              type: "shortcutTriggered",
              shortcutId: nextAction.id,
              ...(event?.diagnosticTraceId
                ? {
                    diagnosticTraceId: event.diagnosticTraceId,
                  }
                : {}),
              ...(event?.shiftKey === true
                ? {
                    shiftKey: true,
                  }
                : {}),
            });
          },
          this.getShortcutBindingOptions(nextAction.id),
        );
      }
    }
    this.shortcutsAllowedForPage = nextShortcutsAllowed;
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
      const storedConfigs = buildSettingsConfig(currentState.settings);
      const highlightColorsId = SETTINGS_CONFIG.highlightColors.id;
      const currentConfig = storedConfigs[highlightColorsId] as
        | {
            colors?: Record<
              number,
              {
                id: string;
                label: string;
                value: string;
              }
            >;
          }
        | undefined;
      const updatedColors = { ...currentConfig?.colors };
      if (config.colorId !== undefined && config.colorValue !== undefined) {
        const numId = Number(config.colorId);
        if (Number.isFinite(numId)) {
          const existingColor = updatedColors[numId];
          updatedColors[numId] = {
            ...existingColor,
            id: config.colorId,
            value: config.colorValue,
            label: existingColor?.label ?? config.colorId,
          };
        }
      }
      if (config.defaultColor !== undefined) {
        storedConfigs[highlightColorsId] = {
          ...storedConfigs[highlightColorsId],
          defaultColor: config.defaultColor,
        };
      }
      storedConfigs[highlightColorsId] = {
        ...storedConfigs[highlightColorsId],
        colors: updatedColors,
      };
      const updated = await buildSettingsFromStorageConfig(storedConfigs);
      await this.updateSettings(updated);
    });
  }
  updateHighlightColorLocally(colorId: string, value: string): void {
    const { settings } = this.state;
    if (!settings) {
      return;
    }
    const colorsDict = settings.highlightColors.config.colors;
    const numId = Number(colorId);
    if (Number.isFinite(numId) && colorsDict[numId]) {
      this.setState({
        settings: {
          ...settings,
          highlightColors: {
            ...settings.highlightColors,
            config: {
              ...settings.highlightColors.config,
              colors: {
                ...colorsDict,
                [numId]: {
                  ...colorsDict[numId],
                  value,
                },
              },
            },
          },
        },
      });
      this.dependencies.events.emitDetached({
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
  async updateSidebarModeLocalConfig(
    config: Partial<SidebarModeLocalConfig>,
  ): Promise<void> {
    await this.enqueueMutation(async () => {
      const { settings } = this.state;
      if (!settings) {
        return;
      }
      const sidebarModeId = "sidebarMode";
      const storedConfigs = buildSettingsConfig(settings);
      storedConfigs[sidebarModeId] = {
        ...storedConfigs[sidebarModeId],
        ...config,
      };
      const updated = await buildSettingsFromStorageConfig(storedConfigs);
      await this.updateSettings(updated);
    });
  }
  async updateSidebarTriggerPosition(
    position: "top" | "bottom",
  ): Promise<void> {
    await this.enqueueMutation(async () => {
      const { settings } = this.state;
      if (!settings) {
        return;
      }
      const sidebarTriggerId = "sidebarTrigger";
      const storedConfigs = buildSettingsConfig(settings);
      storedConfigs[sidebarTriggerId] = {
        ...storedConfigs[sidebarTriggerId],
        position,
      };
      const updated = await buildSettingsFromStorageConfig(storedConfigs);
      await this.updateSettings(updated);
    });
  }
  async updateSidebarTriggerSize(
    size: "small" | "medium" | "large",
  ): Promise<void> {
    await this.enqueueMutation(async () => {
      const { settings } = this.state;
      if (!settings) {
        return;
      }
      const sidebarTriggerId = "sidebarTrigger";
      const storedConfigs = buildSettingsConfig(settings);
      storedConfigs[sidebarTriggerId] = {
        ...storedConfigs[sidebarTriggerId],
        size,
      };
      const updated = await buildSettingsFromStorageConfig(storedConfigs);
      await this.updateSettings(updated);
    });
  }
  async updateHighlightDefaultColorLocal(defaultColor: number): Promise<void> {
    await this.enqueueMutation(async () => {
      const { settings } = this.state;
      if (!settings) {
        return;
      }
      const highlightColorsId = SETTINGS_CONFIG.highlightColors.id;
      const storedConfigs = buildSettingsConfig(settings);
      storedConfigs[highlightColorsId] = {
        ...storedConfigs[highlightColorsId],
        defaultColor,
      };
      const updated = await buildSettingsFromStorageConfig(storedConfigs);
      await this.updateSettings(updated);
    });
  }
}
