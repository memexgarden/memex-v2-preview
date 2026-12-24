import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type {
  LogicPluginFactories,
  LogicPluginLifecycle,
  TaskName,
} from "@app/common/features/core/logic/logic";
import { Logic } from "@app/common/features/core/logic/logic";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import type { SettingsLogicState } from "./logic-state";
import type { SettingsLogicDeps, SettingsLogicProps } from "./logic-types";
import { createSettingsInitialState } from "../utils/settings-initial-state";
import {
  checkInstanceAdminAccess,
  clearRestoreOfEarlierAccount,
  confirmDeleteAccount,
  deleteAccount,
  focusDeleteAccountConfirmationInput,
  generateMcpApiKey,
  handleDeleteAccountConfirmationKeyDown,
  hideDeleteAccountConfirmation,
  manualSyncKindleImport,
  openBillingPortal,
  refreshEntitlements,
  restorePurchase,
  setDeleteAccountConfirmationText,
  setUpKindleImport,
  showDeleteAccountConfirmation,
  syncOrSetUpKindleImport,
} from "../utils/settings-account-operations";
import {
  closeAiProviderConnection,
  onAiProviderConnected,
  openAiProviderConnection,
  refreshAiRuntimeModels,
  refreshAiRuntimeSettings,
  removeAiRuntimeConnection,
  selectAiRuntimeTaskModel,
  selectAskButtonProvider,
  setAskButtonProvider,
  updateAiRuntimeTaskPreference,
  validateAiRuntimeConnection,
} from "../utils/settings-ai-runtime-operations";
import {
  setFacebookReelsIntegrationSaveTypeEnabled,
  setInstagramIntegrationSaveTypeEnabled,
  setTikTokIntegrationSaveTypeEnabled,
  setXIntegrationEnabled,
  setXIntegrationSaveTypeEnabled,
  setYoutubeShortsIntegrationSaveTypeEnabled,
} from "../utils/settings-integration-operations";
import {
  removeAIChatOpenRouterApiKey,
  saveBlocklist,
  saveHighlightColor,
  selectSidebarMode,
  selectSidebarTriggerPosition,
  selectSidebarTriggerSize,
  setAIChatMasterPrompt,
  setAIChatOpenRouterApiKey,
  setBlocklist,
  setConfiguredSettingEnabled,
  setDefaultHighlightColor,
  setFeatureFlagEnabled,
  setHighlightColor,
  setSearchResultDateFormat,
  setSettingEnabled,
  setShortcutActionEnabled,
  setShortcutActionShortcut,
  setSidebarMode,
  setSidebarTriggerPosition,
  setSidebarTriggerSize,
  setSidebarWidth,
  setSidebarWidthFromInput,
} from "../utils/settings-preference-operations";
import {
  addEditOtherSocialLink,
  beginUserProfileEdit,
  discardUserProfileEdits,
  getMemexHandleEditError,
  hasUnsavedProfileEdits,
  removeEditOtherSocialLink,
  saveUserProfile,
  setEditBio,
  setEditDisplayName,
  setEditMemexHandle,
  setEditOtherSocialLink,
  setEditSocialLink,
  setMemexHandleValidation,
} from "../utils/settings-profile-edit-operations";
import {
  uploadUserAvatarFile,
  uploadUserBannerFile,
} from "../utils/settings-profile-image-operations";
import {
  forgetSettingsOfEarlierAccount,
  clearSearchLink,
  handleUIEvent,
  loadSensitiveSettingHints,
  loadSettingsForSettingsRoute,
  matchesSearch,
  openSearchLink,
  setSearchQuery,
  showSavedMessage,
} from "../utils/settings-route-operations";
import {
  fetchProfileFromX,
  unlinkProfileFromX,
} from "../utils/settings-x-profile-operations";
import {
  connectXSync,
  connectXSyncWithOwnKeys,
  disconnectXSync,
  loadXSyncImportEstimate,
  refreshXDeveloperCredentialStatus,
  refreshXSync,
  runXSyncAction,
  removeXDeveloperCredentials,
  saveXDeveloperCredentials,
  startXSyncImport,
} from "../utils/settings-x-sync-operations";
import {
  bindOp,
  createSettingsRuntime,
  reportEarlierAccountFailure,
  type SettingsOperationContext,
} from "../utils/settings-operation-context";
export type {
  SettingsLogicDependencies,
  SettingsLogicDeps,
  SettingsLogicProps,
} from "./logic-types";
export class SettingsLogic<
  Props extends SettingsLogicProps = SettingsLogicProps,
  Plugins extends Record<string, LogicPluginLifecycle> = Record<string, never>,
  Deps extends SettingsLogicDeps = SettingsLogicDeps,
> extends Logic<
  Deps & { initialInputs: Props },
  SettingsLogicState,
  never,
  Plugins
> {
  private readonly runtime = createSettingsRuntime();
  private stopUIEventListener: (() => void) | undefined;
  private readonly pendingSettingsTasks = new Map<
    TaskName<SettingsLogicState>,
    Promise<void>
  >();
  protected runSettingsTask<Result>(
    name: TaskName<SettingsLogicState>,
    task: () => Promise<Result>,
  ): Promise<Result> {
    const run = async (): Promise<Result> => {
      if (this.signal.aborted) return task();
      let result!: Result;
      let failure:
        | {
            error: unknown;
          }
        | undefined;
      await this.executeTask(name, async () => {
        try {
          result = await task();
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
    return this.enqueueSettingsTask(name, run);
  }
  /** Like `runSettingsTask`, but the close of the page interrupts the work. */
  protected runSettingsEffect(
    name: TaskName<SettingsLogicState>,
    task: () => Effect.Effect<void, unknown>,
  ): Promise<void> {
    return this.enqueueSettingsTask(name, async () => {
      if (!this.signal.aborted) await this.executeSettingsEffect(name, task);
    });
  }
  /**
   * A queued write starts and finishes also after the page closes, but only
   * for the account that asked for it.
   */
  protected runSettingsWrite(
    name: TaskName<SettingsLogicState>,
    write: () => Effect.Effect<void, unknown>,
  ): Promise<void> {
    const { globalLogic, bgModules } = this.deps;
    const userId = globalLogic.state.user?.id;
    return this.enqueueSettingsTask(name, async () => {
      if (globalLogic.state.user?.id !== userId) {
        reportEarlierAccountFailure(
          bgModules.errorHandling,
          new Error("Another account signed in before a setting was saved"),
        );
        return;
      }
      await (this.signal.aborted
        ? runBoundaryEffect(write())
        : this.executeSettingsEffect(name, write, Effect.uninterruptible));
    });
  }
  /**
   * Runs a task and gives its failure also to the caller. `protect` covers
   * the capture of the failure too, so a close does not lose it.
   */
  private async executeSettingsEffect(
    name: TaskName<SettingsLogicState>,
    task: () => Effect.Effect<void, unknown>,
    protect: typeof Effect.uninterruptible = (work) => work,
  ): Promise<void> {
    let failure: { error: unknown } | undefined;
    await this.executeTask(name, () =>
      protect(
        task().pipe(
          Effect.tapError((error) =>
            Effect.sync(() => {
              failure = { error };
            }),
          ),
        ),
      ),
    );
    if (failure) throw failure.error;
  }
  /** Tasks with the same name run one after the other. */
  private enqueueSettingsTask<Result>(
    name: TaskName<SettingsLogicState>,
    run: () => Promise<Result>,
  ): Promise<Result> {
    const previous = this.pendingSettingsTasks.get(name);
    const current = previous ? previous.then(run) : run();
    const settled = current.then(
      () => undefined,
      () => undefined,
    );
    this.pendingSettingsTasks.set(name, settled);
    void settled.then(() => {
      if (this.pendingSettingsTasks.get(name) === settled) {
        this.pendingSettingsTasks.delete(name);
      }
    });
    return current;
  }
  private readonly instanceAdminAccessRequest = new LatestRequest(
    () => this.signal,
  );
  /** What the operation functions in `utils/` read and write through. */
  private readonly ctx: SettingsOperationContext = {
    deps: this.deps,
    runtime: this.runtime,
    getSignal: () => this.signal,
    getState: () => this.state,
    setState: (updates) => this.setState(updates),
    getInputs: () => this.currentInputs,
    runSettingsEffect: (name, task) => this.runSettingsEffect(name, task),
    runSettingsWrite: (name, write) => this.runSettingsWrite(name, write),
    executeTask: (name, task) => this.executeTask(name, task),
  };
  protected async onInitialize(): Promise<void> {
    void this.deps.globalLogic.plugins.settings.refreshDeferredSettings();
    this.stopUIEventListener = this.listen(
      this.currentInputs.events,
      this.handleUIEvent,
    );
    clearRestoreOfEarlierAccount(this.ctx);
    this.runtime.settingsUserId = this.deps.globalLogic.state.user?.id;
    this.registerCleanup(
      this.deps.globalLogic.subscribe(() => {
        clearRestoreOfEarlierAccount(this.ctx);
        if (forgetSettingsOfEarlierAccount(this.ctx)) {
          this.loadNextAccount();
        }
      }),
    );
    await Promise.all([
      this.checkInstanceAdminAccess(),
      this.loadStoredSettings(),
      refreshEntitlements(this.ctx).catch((error) => {
        // oxlint-disable-next-line architecture/logic-signal -- diagnostic log: a failed entitlements refresh is logged also when the page has closed.
        this.deps.services.logger.error(
          "Failed to refresh entitlements for settings",
          { error },
        );
      }),
      this.refreshAiRuntimeSettings()
        .then(() =>
          this.refreshAiRuntimeModels({
            onlyMissing: true,
          }),
        )
        .catch(() => undefined),
      this.refreshXDeveloperCredentialStatus().catch(() => undefined),
      this.refreshXSync().catch(() => undefined),
    ]);
  }
  private loadNextAccount(): void {
    const { user } = this.deps.globalLogic.state;
    void this.loadStoredSettings();
    // An open edit still holds the profile of the previous account.
    if (this.state.profileEditSnapshot) {
      void this.beginUserProfileEdit(user ?? null);
    }
    if (!user) return;
    void this.refreshAiRuntimeSettings().catch(() => undefined);
    void this.refreshXDeveloperCredentialStatus().catch(() => undefined);
    void runXSyncAction(this.ctx, { action: "status" });
  }
  private async loadStoredSettings(): Promise<void> {
    await Promise.all([
      loadSettingsForSettingsRoute(this.ctx).catch((error) => {
        // oxlint-disable-next-line architecture/logic-signal -- diagnostic log: a failed settings read is logged also when the page has closed.
        this.deps.services.logger.error(
          "Failed to load full settings for settings route",
          { error },
        );
      }),
      loadSensitiveSettingHints(this.ctx).catch((error) => {
        // oxlint-disable-next-line architecture/logic-signal -- diagnostic log: a failed hints read is logged also when the page has closed.
        this.deps.services.logger.error("Failed to load stored secret hints", {
          error,
        });
      }),
    ]);
  }
  protected onInputsChange(previous: Readonly<Props>): void {
    if (
      previous.instanceAdminContext?.userId !==
        this.currentInputs.instanceAdminContext?.userId ||
      previous.instanceAdminContext?.publicOrigin !==
        this.currentInputs.instanceAdminContext?.publicOrigin
    ) {
      void this.checkInstanceAdminAccess();
    }
    if (
      this.stopUIEventListener &&
      previous.events !== this.currentInputs.events
    ) {
      this.stopUIEventListener();
      this.stopUIEventListener = this.listen(
        this.currentInputs.events,
        this.handleUIEvent,
      );
    }
  }
  protected async onCleanup(): Promise<void> {
    if (this.runtime.savedMessageTimeout != null) {
      clearTimeout(this.runtime.savedMessageTimeout);
      this.runtime.savedMessageTimeout = null;
    }
  }
  constructor(
    deps: Deps & {
      initialInputs: Props;
      plugins?: LogicPluginFactories<Deps, Plugins>;
    },
  ) {
    super({
      deps,
      plugins: deps.plugins,
      initialState: createSettingsInitialState(),
    });
  }
  private handleUIEvent = bindOp(this.ctx, handleUIEvent);
  checkInstanceAdminAccess = (): Promise<void> =>
    checkInstanceAdminAccess(this.ctx, this.instanceAdminAccessRequest.start());
  refreshAiRuntimeSettings = bindOp(this.ctx, refreshAiRuntimeSettings);
  refreshAiRuntimeModels = bindOp(this.ctx, refreshAiRuntimeModels);
  openAiProviderConnection = bindOp(this.ctx, openAiProviderConnection);
  closeAiProviderConnection = bindOp(this.ctx, closeAiProviderConnection);
  onAiProviderConnected = bindOp(this.ctx, onAiProviderConnected);
  openBillingPortal = bindOp(this.ctx, openBillingPortal);
  removeAiRuntimeConnection = bindOp(this.ctx, removeAiRuntimeConnection);
  validateAiRuntimeConnection = bindOp(this.ctx, validateAiRuntimeConnection);
  updateAiRuntimeTaskPreference = bindOp(
    this.ctx,
    updateAiRuntimeTaskPreference,
  );
  selectAiRuntimeTaskModel = bindOp(this.ctx, selectAiRuntimeTaskModel);
  selectAskButtonProvider = bindOp(this.ctx, selectAskButtonProvider);
  setAskButtonProvider = bindOp(this.ctx, setAskButtonProvider);
  showSavedMessage = bindOp(this.ctx, showSavedMessage);
  openSearchLink = bindOp(this.ctx, openSearchLink);
  clearSearchLink = bindOp(this.ctx, clearSearchLink);
  setSearchQuery = bindOp(this.ctx, setSearchQuery);
  hasUnsavedProfileEdits = bindOp(this.ctx, hasUnsavedProfileEdits);
  discardUserProfileEdits = bindOp(this.ctx, discardUserProfileEdits);
  beginUserProfileEdit = bindOp(this.ctx, beginUserProfileEdit);
  setEditDisplayName = bindOp(this.ctx, setEditDisplayName);
  setEditBio = bindOp(this.ctx, setEditBio);
  setEditMemexHandle = bindOp(this.ctx, setEditMemexHandle);
  setMemexHandleValidation = bindOp(this.ctx, setMemexHandleValidation);
  setEditSocialLink = bindOp(this.ctx, setEditSocialLink);
  setEditOtherSocialLink = bindOp(this.ctx, setEditOtherSocialLink);
  addEditOtherSocialLink = bindOp(this.ctx, addEditOtherSocialLink);
  removeEditOtherSocialLink = bindOp(this.ctx, removeEditOtherSocialLink);
  getMemexHandleEditError = bindOp(this.ctx, getMemexHandleEditError);
  saveUserProfile = bindOp(this.ctx, saveUserProfile);
  uploadUserAvatarFile = bindOp(this.ctx, uploadUserAvatarFile);
  uploadUserBannerFile = bindOp(this.ctx, uploadUserBannerFile);
  fetchProfileFromX = bindOp(this.ctx, fetchProfileFromX);
  unlinkProfileFromX = bindOp(this.ctx, unlinkProfileFromX);
  matchesSearch = bindOp(this.ctx, matchesSearch);
  setSettingEnabled = bindOp(this.ctx, setSettingEnabled);
  setHighlightColor = bindOp(this.ctx, setHighlightColor);
  setDefaultHighlightColor = bindOp(this.ctx, setDefaultHighlightColor);
  setSearchResultDateFormat = bindOp(this.ctx, setSearchResultDateFormat);
  setAIChatOpenRouterApiKey = bindOp(this.ctx, setAIChatOpenRouterApiKey);
  removeAIChatOpenRouterApiKey = bindOp(this.ctx, removeAIChatOpenRouterApiKey);
  refreshXDeveloperCredentialStatus = bindOp(
    this.ctx,
    refreshXDeveloperCredentialStatus,
  );
  refreshXSync = bindOp(this.ctx, refreshXSync);
  connectXSync = bindOp(this.ctx, connectXSync);
  connectXSyncWithOwnKeys = bindOp(this.ctx, connectXSyncWithOwnKeys);
  disconnectXSync = bindOp(this.ctx, disconnectXSync);
  loadXSyncImportEstimate = bindOp(this.ctx, loadXSyncImportEstimate);
  startXSyncImport = bindOp(this.ctx, startXSyncImport);
  saveXDeveloperCredentials = bindOp(this.ctx, saveXDeveloperCredentials);
  removeXDeveloperCredentials = bindOp(this.ctx, removeXDeveloperCredentials);
  setAIChatMasterPrompt = bindOp(this.ctx, setAIChatMasterPrompt);
  setXIntegrationEnabled = bindOp(this.ctx, setXIntegrationEnabled);
  setXIntegrationSaveTypeEnabled = bindOp(
    this.ctx,
    setXIntegrationSaveTypeEnabled,
  );
  setInstagramIntegrationSaveTypeEnabled = bindOp(
    this.ctx,
    setInstagramIntegrationSaveTypeEnabled,
  );
  setTikTokIntegrationSaveTypeEnabled = bindOp(
    this.ctx,
    setTikTokIntegrationSaveTypeEnabled,
  );
  setFacebookReelsIntegrationSaveTypeEnabled = bindOp(
    this.ctx,
    setFacebookReelsIntegrationSaveTypeEnabled,
  );
  setYoutubeShortsIntegrationSaveTypeEnabled = bindOp(
    this.ctx,
    setYoutubeShortsIntegrationSaveTypeEnabled,
  );
  setBlocklist = bindOp(this.ctx, setBlocklist);
  saveBlocklist = bindOp(this.ctx, saveBlocklist);
  setFeatureFlagEnabled = bindOp(this.ctx, setFeatureFlagEnabled);
  saveHighlightColor = bindOp(this.ctx, saveHighlightColor);
  setShortcutActionEnabled = bindOp(this.ctx, setShortcutActionEnabled);
  setShortcutActionShortcut = bindOp(this.ctx, setShortcutActionShortcut);
  setConfiguredSettingEnabled = bindOp(this.ctx, setConfiguredSettingEnabled);
  selectSidebarTriggerPosition = bindOp(this.ctx, selectSidebarTriggerPosition);
  selectSidebarTriggerSize = bindOp(this.ctx, selectSidebarTriggerSize);
  selectSidebarMode = bindOp(this.ctx, selectSidebarMode);
  setSidebarWidthFromInput = bindOp(this.ctx, setSidebarWidthFromInput);
  setSidebarTriggerPosition = bindOp(this.ctx, setSidebarTriggerPosition);
  setSidebarTriggerSize = bindOp(this.ctx, setSidebarTriggerSize);
  setSidebarMode = bindOp(this.ctx, setSidebarMode);
  setSidebarWidth = bindOp(this.ctx, setSidebarWidth);
  showDeleteAccountConfirmation = bindOp(
    this.ctx,
    showDeleteAccountConfirmation,
  );
  focusDeleteAccountConfirmationInput = focusDeleteAccountConfirmationInput;
  hideDeleteAccountConfirmation = bindOp(
    this.ctx,
    hideDeleteAccountConfirmation,
  );
  setDeleteAccountConfirmationText = bindOp(
    this.ctx,
    setDeleteAccountConfirmationText,
  );
  handleDeleteAccountConfirmationKeyDown = bindOp(
    this.ctx,
    handleDeleteAccountConfirmationKeyDown,
  );
  confirmDeleteAccount = bindOp(this.ctx, confirmDeleteAccount);
  deleteAccount = bindOp(this.ctx, deleteAccount);
  generateMcpApiKey = bindOp(this.ctx, generateMcpApiKey);
  syncOrSetUpKindleImport = bindOp(this.ctx, syncOrSetUpKindleImport);
  manualSyncKindleImport = bindOp(this.ctx, manualSyncKindleImport);
  setUpKindleImport = bindOp(this.ctx, setUpKindleImport);
  restorePurchase = bindOp(this.ctx, restorePurchase);
}
