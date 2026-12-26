import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { DomHost } from "@/features/core/logic/dom-host";
import { Logic } from "@app/common/features/core/logic/logic";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import { ConfirmationDialogPlugin } from "@/features/core/ui/components/confirmation-dialog";
import type {
  DashboardRoute,
  ExtUIContextType,
} from "@/features/core/live/ui/types";
import type { UIThemePreference } from "@/features/ui-theme/utils/ui-theme-bootstrap";
import type { DashboardActionMode } from "../utils/dashboard-overlay-meta";
import {
  type DashboardImportProgressModel,
  isDashboardImportProgressFinished,
} from "../utils/import-progress-model";
import type { KindleImportSettings } from "@app/common/features/books/types";
import type { TagEntity } from "@app/common/features/page-interactions/types";
import { hasMemexExtensionInjection } from "@/features/core/utils/has-extension-injection";
import type { AgentPluginId } from "@/features/external-agent-handoff/types";
import {
  FEATUREBASE_SUPPORT_CHAT_VISIBILITY_EVENT,
  type FeaturebaseSupportChatVisibilityDetail,
} from "@/features/help/types";
import { AddContentShortcutController } from "../utils/add-content-shortcuts";
import {
  type DashboardActionBarState,
  getInitialDashboardActionBarState,
} from "../utils/dashboard-action-bar-state";
import {
  type ActionBarKindleImportCore,
  cancelKindleImportStatusRead,
  getGlobalKindleImportSettings,
  listenToKindleImportStatus,
  readKindleImportStateForUser,
  startKindleImportLoginFlow,
  syncKindleImportNow,
  syncKindleImportSettingsFromGlobalState,
} from "../ui/dashboard-action-bar-kindle-import";
import { toggleDashboardHelpChat } from "../ui/dashboard-action-bar-help-chat";

export type DashboardActionBarDependencies = Pick<
  ExtUIContextType,
  "services" | "globalLogic" | "bgModules" | "storage"
>;

export const ADD_CONTENT_MENU_ACTIONS = [
  "openAddContent",
  "openAddContentFiles",
  "createAddContentView",
  "openAutoTaggingManager",
] as const;

type AddContentMenuAction = (typeof ADD_CONTENT_MENU_ACTIONS)[number];

export interface DashboardActionBarProps extends Pick<
  ExtUIContextType,
  "events" | "uiCapabilities"
> {
  /** The user's Kindle import config; a change re-syncs the Kindle state. */
  userKindleImportConfig?: KindleImportSettings | null;
  /** The signed-in user's id; a user who arrives after mount gets the mount's Kindle import read. */
  userId?: string;
  canUseKindleImport?: boolean;
  hasInstalledExtension?: boolean;
  activeRoute?: DashboardRoute;
  isMobileSidebarContext?: boolean;
  canOpenSideColumn?: boolean;
  canUseAddContentShortcuts?: boolean;
  dashboardImportProgress?: DashboardImportProgressModel | null;
  onOpenFileDropOverlay?: () => void;
  onCreateView?: () => void;
  onCloseActiveSidebarRoute?: () => void;
  onCloseMode?: (mode: DashboardActionMode) => void;
  onSelectMode?: (
    mode: DashboardActionMode,
    options: { openInSideColumn: boolean; shiftKey?: boolean },
  ) => void;
}

export class DashboardActionBarLogic extends Logic<
  DashboardActionBarDependencies & {
    /** Installs the add-content keyboard shortcuts while initialized. */
    connectsShortcuts?: boolean;
    initialInputs: DashboardActionBarProps;
  },
  DashboardActionBarState,
  never,
  { confirmation: ConfirmationDialogPlugin }
> {
  private ready = false;
  private kindleImportStatusRequestOwner = this.signal;
  private kindleImportStatusRequest = new LatestRequest(
    this.kindleImportStatusRequestOwner,
  );
  /** What the Kindle import functions in `ui/` read and write through. */
  private readonly kindleImport: ActionBarKindleImportCore = {
    deps: this.deps,
    statusUser: { id: null },
    getSignal: () => this.signal,
    getStatusRequest: () => this.kindleImportStatusRequest,
    getState: () => this.state,
    setState: (updates) => this.setState(updates),
    getInputs: () => this.currentInputs,
    executeTask: (name, task) => this.executeTask(name, task),
  };
  private readonly addContentShortcuts =
    new AddContentShortcutController<AddContentMenuAction>({
      actions: ADD_CONTENT_MENU_ACTIONS,
      isAddContentMenuOpen: () => this.state.isAddContentMenuOpen,
      canUseAddContentShortcuts: () =>
        this.currentInputs.canUseAddContentShortcuts ?? false,
      getDashboardImportProgress: () =>
        this.currentInputs.dashboardImportProgress ?? null,
      selectAddContentMenuAction: (action) =>
        this.selectAddContentMenuAction(action),
      triggerAddContentButton: (progress) =>
        this.triggerAddContentButton(progress),
    });

  constructor(
    deps: DashboardActionBarDependencies & {
      initialInputs: DashboardActionBarProps;
    },
  ) {
    const kindleSettings =
      deps.initialInputs.userId == null
        ? null
        : (deps.initialInputs.userKindleImportConfig ??
          deps.globalLogic.plugins.settings.state.settings?.kindleImport
            ?.config ??
          null);
    super({
      deps,

      plugins: {
        confirmation: () => new ConfirmationDialogPlugin({}),
      },
      initialState: getInitialDashboardActionBarState(kindleSettings),
    });
  }

  protected onInputsChange(previous: DashboardActionBarProps): void {
    if (!this.ready) return;
    const inputs = this.currentInputs;
    if (
      this.deps.connectsShortcuts &&
      inputs.canUseAddContentShortcuts !== previous.canUseAddContentShortcuts
    ) {
      this.addContentShortcuts.sync();
    }
    const kindleImport = this.kindleImport;
    if (inputs.userId !== previous.userId) {
      this.setState({ isKindleImportSyncing: false });
    }
    if (
      getGlobalKindleImportSettings(
        kindleImport,
        previous.userKindleImportConfig,
      ) !==
      getGlobalKindleImportSettings(kindleImport, inputs.userKindleImportConfig)
    ) {
      syncKindleImportSettingsFromGlobalState(kindleImport);
    }
    if (inputs.userId !== previous.userId) {
      this.hydrateBulkProgress(this.signal);
      if (inputs.userId == null) {
        cancelKindleImportStatusRead(kindleImport);
        kindleImport.statusUser.id = null;
      } else {
        readKindleImportStateForUser(kindleImport);
      }
    }
  }

  protected async onInitialize(): Promise<void> {
    const signal = this.signal;
    if (this.kindleImportStatusRequestOwner !== signal) {
      this.kindleImportStatusRequestOwner = signal;
      this.kindleImportStatusRequest = new LatestRequest(signal);
      if (this.state.kindleImportStatusState === "running") {
        this.setState({
          kindleImportStatusState: "pristine",
          kindleImportStatusError: null,
        });
      }
    }
    if (this.deps.connectsShortcuts) {
      this.addContentShortcuts.sync();
      this.registerCleanup(
        this.subscribe(() => {
          if (signal.aborted) return;
          this.addContentShortcuts.sync();
        }),
      );
    }
    this.registerCleanup(listenToKindleImportStatus(this.kindleImport, signal));
    // A restart can restore task state before onCleanup runs.
    signal.addEventListener(
      "abort",
      () => {
        this.kindleImportStatusRequest.cancel();
        if (this.state.kindleImportStatusState === "running") {
          this.kindleImport.statusUser.id = null;
        }
      },
      { once: true },
    );
    // Effect: the Featurebase messenger's open state lives outside React
    window.addEventListener(
      FEATUREBASE_SUPPORT_CHAT_VISIBILITY_EVENT,
      this.handleHelpChatVisibility,
      { signal },
    );
    this.registerCleanup(
      this.deps.globalLogic.plugins.settings.subscribe(() => {
        if (signal.aborted) return;
        syncKindleImportSettingsFromGlobalState(this.kindleImport);
      }),
    );
    this.ready = true;
    readKindleImportStateForUser(this.kindleImport);
    this.hydrateBulkProgress(signal);
  }

  private hydrateBulkProgress(signal: AbortSignal): void {
    void this.deps.globalLogic
      .hydrateSaveContentBulkImportProgressFromCache()
      .catch((error) => {
        if (signal.aborted) return;
        this.deps.bgModules.errorHandling.events.emitDetached({
          type: "captureError",
          error,
          options: {
            context: "Failed to hydrate bulk import progress",
            errorClass: "yellow",
          },
        });
        this.deps.services.logger.error(
          "Failed to hydrate bulk import progress",
          { error },
        );
      });
  }

  readonly downloadAnchor = new DomHost<HTMLElement>();

  readonly themeSelectorAnchor = new DomHost<HTMLElement>();

  readonly profileAnchor = new DomHost<HTMLElement>();

  /** The account avatar image's loading status for `src`: a finished load or a failed one ends the account slot's skeleton for that src. */
  setAccountAvatarImageStatus = (
    src: string | undefined,
    status: "idle" | "loading" | "loaded" | "error",
  ) => {
    const accountAvatarSettledSrc =
      src != null && (status === "loaded" || status === "error") ? src : null;
    if (this.state.accountAvatarSettledSrc === accountAvatarSettledSrc) {
      return;
    }

    this.setState({ accountAvatarSettledSrc });
  };

  readonly addContentMenuAnchor = new DomHost<HTMLElement>();

  selectAddContentMenuAction = (action: AddContentMenuAction): void => {
    this[action]();
  };

  private openAddContentFiles = (): void => {
    this.closeAddContentMenu();
    this.currentInputs.onOpenFileDropOverlay?.();
  };

  private createAddContentView = (): void => {
    this.closeAddContentMenu();
    this.currentInputs.onCreateView?.();
  };

  toggleAddContentMenu = () => {
    this.setState({
      isAddContentMenuOpen: !this.state.isAddContentMenuOpen,
      isDownloadMenuOpen: false,
      isProfileMenuOpen: false,
    });
  };

  triggerAddContentButton = (progress: DashboardImportProgressModel | null) => {
    if (isDashboardImportProgressFinished(progress)) {
      this.hideDashboardImportProgress();
      return;
    }
    this.toggleAddContentMenu();
  };

  hideDashboardImportProgress = () => {
    this.deps.globalLogic.hideSaveContentBulkImportProgress();
  };

  clickSavePageButton = (params: {
    shiftKey: boolean;
    showsDelete: boolean;
  }) => {
    const { globalLogic } = this.deps;
    if (params.shiftKey) {
      globalLogic.showCurrentWindowTabImportOverlay();
    } else if (params.showsDelete) {
      globalLogic.showDeletePageConfirmation();
    } else {
      this.currentInputs.events.emitDetached({
        type: "dashboardPageSaveRequested",
      });
    }
  };

  closeActiveMobileSidebarRouteOnRepeat = (route: DashboardRoute) => {
    const { isMobileSidebarContext, activeRoute, onCloseActiveSidebarRoute } =
      this.currentInputs;
    if (
      !isMobileSidebarContext ||
      activeRoute !== route ||
      onCloseActiveSidebarRoute == null
    ) {
      return false;
    }
    onCloseActiveSidebarRoute();
    return true;
  };

  clickModeButton = (
    mode: DashboardActionMode,
    params: { shiftKey: boolean; showsClose: boolean },
  ) => {
    const route = mode === "ask" ? "agent-chat" : "search";
    if (this.closeActiveMobileSidebarRouteOnRepeat(route)) {
      return;
    }
    const { onCloseMode, onSelectMode, canOpenSideColumn } = this.currentInputs;
    if (params.showsClose) {
      onCloseMode?.(mode);
      return;
    }
    onSelectMode?.(mode, {
      openInSideColumn: canOpenSideColumn !== false && params.shiftKey,
      ...(params.shiftKey ? { shiftKey: true } : {}),
    });
  };

  /** With two options a click on the current one picks the other. */
  selectThemePreference = (
    value: string | undefined,
    options: { value: UIThemePreference }[],
    current: UIThemePreference,
  ) => {
    const selected = options.find(
      (option) => option.value === (value ?? current),
    );
    const next =
      selected != null && options.length === 2 && selected.value === current
        ? options.find((option) => option.value !== selected.value)
        : selected;
    if (next == null) {
      return;
    }
    void this.deps.globalLogic.setColorThemePreference(next.value);
    this.closeThemeSelector();
  };

  closeAddContentMenu = () => {
    if (!this.state.isAddContentMenuOpen) {
      return;
    }

    this.setState({ isAddContentMenuOpen: false });
  };

  openAddContent = () => {
    this.setState({
      isAddContentOpen: true,
      isAddContentMenuOpen: false,
      isDownloadMenuOpen: false,
      isProfileMenuOpen: false,
    });
  };

  setAddContentText = (addContentText: string) => {
    this.setState({ addContentText });
  };

  selectAddContentTag = (tag: TagEntity) => {
    if (this.state.addContentSelectedTagIds.includes(tag.id)) {
      return;
    }

    this.setState({
      addContentSelectedTagIds: [
        ...this.state.addContentSelectedTagIds,
        tag.id,
      ],
    });
  };

  removeAddContentTag = (tagId: string) => {
    this.setState({
      addContentSelectedTagIds: this.state.addContentSelectedTagIds.filter(
        (selectedTagId) => selectedTagId !== tagId,
      ),
    });
  };

  confirmCloseAddContent = (): boolean => {
    const isDirty =
      this.state.addContentText.trim().length > 0 ||
      this.state.addContentSelectedTagIds.length > 0;
    if (!isDirty) {
      return true;
    }

    void this.plugins.confirmation
      .request("Discard links?")
      .then((confirmed) => {
        if (confirmed) this.closeAddContent();
      });
    return false;
  };

  requestCloseAddContent = () => {
    if (this.confirmCloseAddContent()) this.closeAddContent();
  };

  closeAddContent = () => {
    this.setState({
      isAddContentOpen: false,
      addContentText: "",
      addContentSelectedTagIds: [],
    });
  };

  importAddContentUrls = () => {
    const urls = this.state.addContentText
      .split(/[,\n]/)
      .map((value) => value.trim())
      .filter(Boolean);

    if (urls.length === 0) {
      return;
    }

    const tagIds =
      this.state.addContentSelectedTagIds.length > 0
        ? this.state.addContentSelectedTagIds
        : undefined;
    void runBoundaryEffect(
      Effect.tryPromise({
        try: () =>
          this.deps.globalLogic.importDashboardUrls({
            urls,
            source: "dashboard-manual",
            trigger: "add-content",
            tagIds,
          }),
        catch: (error) => {
          this.deps.services.logger.error("Failed to import dashboard URLs", {
            error,
          });
          return error;
        },
      }).pipe(Effect.uninterruptible, Effect.ignore),
    );
    this.setState({
      isAddContentOpen: false,
      addContentText: "",
      addContentSelectedTagIds: [],
    });
  };

  toggleDownloadMenu = () => {
    const isDownloadMenuOpen = !this.state.isDownloadMenuOpen;
    this.setState({
      isDownloadMenuOpen,
      hasDownloadMenuMounted: true,
      isProfileMenuOpen: false,
    });
  };

  closeDownloadMenu = () => {
    if (!this.state.isDownloadMenuOpen) {
      return;
    }

    this.setState({ isDownloadMenuOpen: false });
  };

  toggleThemeSelector = () => {
    this.setState({
      isThemeSelectorOpen: !this.state.isThemeSelectorOpen,
      hasThemeSelectorMounted: true,
      isDownloadMenuOpen: false,
      isProfileMenuOpen: false,
    });
  };

  closeThemeSelector = () => {
    if (!this.state.isThemeSelectorOpen) {
      return;
    }

    this.setState({ isThemeSelectorOpen: false });
  };

  openAgentPluginSetup = (agentPlugin: AgentPluginId) => {
    this.setState({
      activeAgentPluginSetup: agentPlugin,
      isDownloadMenuOpen: false,
    });
  };

  closeAgentPluginSetup = () => {
    this.setState({ activeAgentPluginSetup: null });
  };

  dismissKindleImportAlert = () => {
    this.setState({ kindleImportAlertDismissed: true });
  };

  openKindleInstallOverlay = () => {
    this.setState({
      isKindleInstallOverlayOpen: true,
      isKindleImportStartingOverlayOpen: false,
      kindleImportStartError: null,
      isDownloadMenuOpen: false,
    });
  };

  closeKindleInstallOverlay = () => {
    this.setState({ isKindleInstallOverlayOpen: false });
  };

  openKindleImportStartingOverlay = () => {
    this.setState({
      isKindleImportStartingOverlayOpen: true,
      kindleImportStartError: null,
      isKindleInstallOverlayOpen: false,
      isDownloadMenuOpen: false,
    });
  };

  setKindleImportStartError = (kindleImportStartError: string) => {
    this.setState({
      isKindleImportStartingOverlayOpen: true,
      kindleImportStartError,
      isKindleInstallOverlayOpen: false,
    });
  };

  closeKindleImportStartingOverlay = () => {
    this.setState({
      isKindleImportStartingOverlayOpen: false,
      kindleImportStartError: null,
    });
  };

  manualSyncKindleImport = () => {
    syncKindleImportNow(this.kindleImport);
  };

  startKindleImportLogin = (): Promise<void> => {
    this.closeDownloadMenu();
    if (!(
      this.currentInputs.hasInstalledExtension ?? hasMemexExtensionInjection()
    )) {
      this.openKindleInstallOverlay();
      return Promise.resolve();
    }

    return startKindleImportLoginFlow(
      this.kindleImport,
      this.setKindleImportStartError,
    );
  };

  toggleProfileMenu = () => {
    this.setState({
      isProfileMenuOpen: !this.state.isProfileMenuOpen,
      hasProfileMenuMounted: true,
      isDownloadMenuOpen: false,
    });
  };

  closeProfileMenu = () => {
    if (!this.state.isProfileMenuOpen) {
      return;
    }

    this.setState({ isProfileMenuOpen: false });
  };

  openAutoTaggingManager = () => {
    this.setState({
      isAutoTaggingManagerOpen: true,
      isAddContentMenuOpen: false,
      isDownloadMenuOpen: false,
      isProfileMenuOpen: false,
    });
  };

  closeAutoTaggingManager = () => {
    this.setState({ isAutoTaggingManagerOpen: false });
  };

  setHoveredMode = (hoveredMode: "search" | "ask" | null) => {
    this.setState({ hoveredMode });
  };

  setSavePageButtonHovered = (isSavePageButtonHovered: boolean) => {
    this.setState({ isSavePageButtonHovered });
  };

  toggleHelpChat = async (params: {
    anchor: Element;
    fallbackToHelpDesk: boolean;
  }): Promise<void> => {
    await this.executeTask("helpChat", () =>
      toggleDashboardHelpChat({
        bgModules: this.deps.bgModules,
        uiCapabilities: this.currentInputs.uiCapabilities,
        getSignal: () => this.signal,
        ...params,
      }),
    );
  };

  private handleHelpChatVisibility = (event: Event): void => {
    const { isOpen } = (
      event as CustomEvent<FeaturebaseSupportChatVisibilityDetail>
    ).detail;
    this.setState({ isHelpChatOpen: isOpen });
  };

  protected async onCleanup(): Promise<void> {
    this.ready = false;
    this.kindleImportStatusRequest.cancel();
    this.addContentShortcuts.disconnect();
  }
}
