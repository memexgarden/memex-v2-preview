import { LogicPlugin } from "@app/common/features/core/logic/logic-plugin";
import type { ReaderSidebarContent } from "@/features/reader-sidebar/types";
import { resolveSidebarMode } from "../../utils/sidebar-mode";
import type {
  SidebarDisplayMode,
  SidebarLayout,
} from "../../utils/sidebar-mode";
import { shouldShowActivationIntro } from "./sidebar-onboarding-state";
import type {
  SidebarViewActions,
  SidebarViewDependencies,
  SidebarViewInputs,
  SidebarViewSource,
  SidebarViewState,
} from "./view-logic-types";

const shouldMountDashboard = (
  sidebarState: SidebarViewSource,
  inputs: SidebarViewInputs,
): boolean =>
  inputs.showContentLoadingState !== true &&
  (sidebarState.mode === "sidebar" || sidebarState.isDashboardRuntimePreloaded);

/**
 * Owns the Sidebar's view state (menus, activation intro, optimistic display
 * mode) and the footer actions. It follows the state of the sidebar that owns
 * it, from `start` until the cleanup.
 */
export class SidebarViewPlugin extends LogicPlugin<
  SidebarViewDependencies,
  SidebarViewState
> {
  readonly ribbonRef = { current: null as HTMLDivElement | null };
  readonly sidebarOverlayId = `sidebar-${Date.now()}`;
  private sidebarAnimationTimer?: ReturnType<typeof setTimeout>;
  /** The inputs that the view state follows. */
  private inputs = this.deps.initial.inputs;
  private didActivationIntroApply: boolean | null = null;
  private lastSidebarMode: SidebarViewSource["mode"] | null = null;
  private lastSidebarOpenTracking: {
    isSidebarOpen: boolean;
    hasSidebarBeenOpened: boolean;
  } | null = null;
  private stopListeningToEvents?: () => void;

  constructor(deps: SidebarViewDependencies) {
    super({
      deps,
      initialState: {
        isMoreMenuOpen: false,
        isSidebarMenuOpen: false,
        menuTriggerViewportY: null,
        isToolsSheetOpen: false,
        hasMountedSidebarMenuOverlay: false,
        hasDismissedActivationIntro: false,
        dismissedUpdateVersion: null,
        // The optimistic mode is cleared on mount and whenever the
        // configured or default mode changes.
        optimisticSidebarMode: null,
        suppressSaveDeleteHover: false,
        isAutoHighlightColorPickerOpen: false,
        hasMountedDashboard: shouldMountDashboard(
          deps.initial.sidebarState,
          deps.initial.inputs,
        ),
        currentPostHasVideo: false,
        previousSidebarOpen: null,
        ribbonAddTagsElement: null,
        sidebarMenuButtonElement: null,
      },
    });
  }

  /**
   * The sidebar calls this at the end of each start. It is not in
   * `onInitialize`, which runs before the sidebar connects and resets its state.
   */
  start(): void {
    this.handleInputsChange();
    this.registerCleanup(
      this.deps.subscribeToSidebar(() => this.handleSidebarStateChange()),
    );
    this.listenToEvents();
    this.handleSidebarStateChange();
  }

  dismissUpdateVersion = (dismissedUpdateVersion: string): void =>
    this.setState({ dismissedUpdateVersion });

  /** The sidebar has new inputs. A stopped view takes them when it starts. */
  handleInputsChange(): void {
    if (this.signal.aborted) {
      return;
    }
    const previous = this.inputs;
    const current = this.deps.getInputs();
    this.inputs = current;
    if (
      (previous.defaultSidebarMode ?? "overlay") !==
        (current.defaultSidebarMode ?? "overlay") ||
      previous.configuredSidebarMode !== current.configuredSidebarMode
    ) {
      this.clearOptimisticSidebarMode();
    }
    if (
      previous.showContentLoadingState !== current.showContentLoadingState &&
      current.showContentLoadingState !== true
    ) {
      this.syncDashboardMount();
    }
    this.followActivationIntro();
    if (
      previous.useMobileActionBarLayout !== current.useMobileActionBarLayout
    ) {
      this.syncSidebarOpenTracking();
    }
    if (previous.events !== current.events) {
      this.listenToEvents();
    }
  }

  protected async onCleanup(): Promise<void> {
    if (this.sidebarAnimationTimer) {
      clearTimeout(this.sidebarAnimationTimer);
    }
  }

  private get sidebar(): SidebarViewActions {
    return this.deps.getActions();
  }

  private listenToEvents(): void {
    this.stopListeningToEvents?.();
    this.stopListeningToEvents = this.listen(this.inputs.events, (event) => {
      if (event.type === "sidebarMenuOpenRequested") {
        this.closeTagPickerBeforeRoute();
        this.setSidebarMenuOpen(true, event.triggerViewportY);
        return;
      }
      if (event.type !== "dashboardSidebarDisplayModeToggleRequested") {
        return;
      }

      this.setOptimisticSidebarMode(
        this.getSidebarMode() === "overlay" ? "sideBySide" : "overlay",
      );
    });
  }

  private getSidebarMode(): SidebarDisplayMode {
    const inputs = this.inputs;
    return resolveSidebarMode({
      shouldUseSideBySideMobileBrowserLayout:
        inputs.shouldUseSideBySideMobileBrowserLayout,
      useMobileActionBarLayout: inputs.useMobileActionBarLayout,
      optimisticSidebarMode: this.state.optimisticSidebarMode,
      defaultSidebarMode: inputs.defaultSidebarMode,
      configuredSidebarMode: inputs.configuredSidebarMode,
    });
  }

  private handleSidebarStateChange(): void {
    const { mode } = this.deps.getSidebarState();
    if (mode !== this.lastSidebarMode) {
      this.lastSidebarMode = mode;
      if (mode !== "sidebar" && mode !== "ribbon") {
        this.setSidebarMenuOpen(false);
      }
      this.syncActivationIntroDismissal();
    }
    this.followActivationIntro();
    this.syncSidebarOpenTracking();
    this.syncDashboardMount();
  }

  /** The Dashboard mounts the first time the sidebar opens or preloads it, then stays mounted. */
  private syncDashboardMount(): void {
    if (
      !this.state.hasMountedDashboard &&
      shouldMountDashboard(this.deps.getSidebarState(), this.inputs)
    ) {
      this.setState({ hasMountedDashboard: true });
    }
  }

  private doesActivationIntroApply(): boolean {
    return shouldShowActivationIntro({
      ...this.inputs,
      setForceOpen: this.deps.getSidebarState().setForceOpen,
    });
  }

  private followActivationIntro(): void {
    const applies = this.doesActivationIntroApply();
    if (applies === this.didActivationIntroApply) {
      return;
    }
    this.didActivationIntroApply = applies;
    this.syncActivationIntroDismissal();
  }

  private syncActivationIntroDismissal(): void {
    if (!this.doesActivationIntroApply()) {
      this.setActivationIntroDismissed(false);
      return;
    }
    if (this.deps.getSidebarState().mode !== "default") {
      this.setActivationIntroDismissed(true);
    }
  }

  private syncSidebarOpenTracking(): void {
    const sidebarState = this.deps.getSidebarState();
    const isSidebarOpen =
      sidebarState.mode === "sidebar" ||
      (this.inputs.useMobileActionBarLayout && sidebarState.isTagPickerOpen);
    const { hasSidebarBeenOpened } = sidebarState;
    const last = this.lastSidebarOpenTracking;
    if (
      last?.isSidebarOpen === isSidebarOpen &&
      last.hasSidebarBeenOpened === hasSidebarBeenOpened
    ) {
      return;
    }
    this.lastSidebarOpenTracking = { isSidebarOpen, hasSidebarBeenOpened };
    this.markSidebarOpen(isSidebarOpen, hasSidebarBeenOpened);
  }

  /** Callback refs: the render anchors overlays to these elements. */
  setRibbonAddTagsElement = (element: HTMLButtonElement | null): void =>
    this.setState({ ribbonAddTagsElement: element });

  setSidebarMenuButtonElement = (element: HTMLButtonElement | null): void =>
    this.setState({ sidebarMenuButtonElement: element });

  setMoreMenuOpen = (isMoreMenuOpen: boolean): void =>
    this.setState({ isMoreMenuOpen });

  toggleMoreMenu = (): void => this.setMoreMenuOpen(!this.state.isMoreMenuOpen);

  setSidebarMenuOpen = (
    isSidebarMenuOpen: boolean,
    triggerViewportY: number | null = null,
  ): void => {
    const wasOpen = this.state.isSidebarMenuOpen;
    this.setState({
      isSidebarMenuOpen,
      menuTriggerViewportY: isSidebarMenuOpen ? triggerViewportY : null,
      ...(isSidebarMenuOpen ? { hasMountedSidebarMenuOverlay: true } : {}),
    });
    if (isSidebarMenuOpen && !wasOpen) {
      this.sidebar.cancelRibbonClose();
    }
  };

  toggleSidebarMenu = (triggerViewportY?: number | null): void =>
    this.setSidebarMenuOpen(!this.state.isSidebarMenuOpen, triggerViewportY);

  closeToolsSheet = (): void => this.setState({ isToolsSheetOpen: false });

  toggleToolsSheet = (): void => {
    if (this.state.isToolsSheetOpen) {
      this.closeToolsSheet();
      return;
    }
    this.closeSheetsForTools();
    this.setState({ isToolsSheetOpen: true });
  };

  private closeSheetsForTools(): void {
    this.setSidebarMenuOpen(false);
    this.setMoreMenuOpen(false);
    if (this.deps.getSidebarState().isTagPickerOpen) {
      this.closeTagPickerForMobileSidebar();
    } else if (this.deps.getSidebarState().mode === "sidebar") {
      void this.sidebar.setMode("default");
    }
  }

  setActivationIntroDismissed = (hasDismissedActivationIntro: boolean): void =>
    this.setState({ hasDismissedActivationIntro });

  dismissActivationIntro = (): void => {
    if (!this.doesActivationIntroApply()) {
      return;
    }

    this.setActivationIntroDismissed(true);
  };

  openActionRibbon = (): void => {
    this.dismissActivationIntro();
    void this.sidebar.setMode("ribbon");
  };

  handleActivationIntroPointerMove = (
    event: MouseEvent,
    triggerSize: "small" | "medium" | "large",
    triggerPosition: "top" | "bottom",
  ): void => {
    const triggerZoneSize =
      triggerSize === "small" ? 36 : triggerSize === "large" ? 52 : 44;
    const withinTriggerZoneX =
      event.clientX >= window.innerWidth - triggerZoneSize;
    const withinTriggerZoneY =
      triggerPosition === "bottom"
        ? event.clientY >= window.innerHeight - triggerZoneSize
        : event.clientY <= triggerZoneSize;

    if (withinTriggerZoneX && withinTriggerZoneY) {
      this.dismissActivationIntro();
      if (this.deps.getSidebarState().mode === "default") {
        void this.sidebar.setMode("ribbon");
      }
    }
  };

  handleRibbonMouseEnter = (): void => {
    this.dismissActivationIntro();
    this.sidebar.cancelRibbonClose();
  };

  handleRibbonMouseLeave = (): void => {
    if (
      this.state.isSidebarMenuOpen ||
      this.deps.getSidebarState().isActionRibbonDragging
    ) {
      return;
    }
    this.sidebar.scheduleRibbonClose();
  };

  setOptimisticSidebarMode = (
    optimisticSidebarMode: SidebarViewState["optimisticSidebarMode"],
  ): void => this.setState({ optimisticSidebarMode });

  clearOptimisticSidebarMode = (): void => this.setOptimisticSidebarMode(null);

  setSuppressSaveDeleteHover = (suppressSaveDeleteHover: boolean): void =>
    this.setState({ suppressSaveDeleteHover });

  setAutoHighlightColorPickerOpen = (
    isAutoHighlightColorPickerOpen: boolean,
  ): void => this.setState({ isAutoHighlightColorPickerOpen });

  toggleAutoHighlightColorPicker = (): void =>
    this.setAutoHighlightColorPickerOpen(
      !this.state.isAutoHighlightColorPickerOpen,
    );

  selectAutoHighlightColor = (colorId: number): void => {
    this.setAutoHighlightColorPickerOpen(false);
    void this.sidebar.setDefaultHighlightColor(colorId);
  };

  setCurrentPostHasVideo = (currentPostHasVideo: boolean): void => {
    if (this.state.currentPostHasVideo !== currentPostHasVideo) {
      this.setState({ currentPostHasVideo });
    }
  };

  private markSidebarOpen(
    isSidebarOpen: boolean,
    hasSidebarBeenOpened: boolean,
  ): void {
    if (!hasSidebarBeenOpened) return;
    if (this.state.previousSidebarOpen === null) {
      this.setState({ previousSidebarOpen: isSidebarOpen });
      return;
    }
    if (this.state.previousSidebarOpen === isSidebarOpen) return;
    if (this.sidebarAnimationTimer) {
      clearTimeout(this.sidebarAnimationTimer);
    }
    this.sidebarAnimationTimer = setTimeout(
      () => {
        this.setState({ previousSidebarOpen: isSidebarOpen });
        this.sidebarAnimationTimer = undefined;
      },
      isSidebarOpen ? 250 : 200,
    );
  }

  closeSidebarOverlay = (): void => {
    if (this.deps.getSidebarState().isTagPickerOpen) {
      this.closeTagPickerForMobileSidebar();
    } else {
      void this.sidebar.setMode("default");
    }
  };

  closeTagPickerForMobileSidebar = (): void => {
    this.sidebar.closeTagPicker();
    if (this.inputs.useMobileActionBarLayout) {
      this.setSidebarMenuOpen(false);
      void this.sidebar.setMode("default");
    }
  };

  openTagPickerFromFooter = (shiftKey: boolean): void => {
    if (shiftKey) {
      this.sidebar.openAutoTaggingManager();
      return;
    }

    if (this.deps.getSidebarState().isTagPickerOpen) {
      this.closeTagPickerForMobileSidebar();
      return;
    }
    this.setSidebarMenuOpen(false);
    void this.sidebar.openTagPicker();
    if (this.inputs.useMobileActionBarLayout) {
      void this.sidebar.setMode("sidebar");
    }
  };

  /** Floating applies to Ask AI; the other two layouts are the docked sidebar's display modes. */
  selectSidebarLayout = (layout: SidebarLayout): void => {
    this.closeTagPickerBeforeRoute();
    void this.sidebar.setAskAiDisplay(
      layout === "floating" ? "floating" : "sidebar",
    );
    if (layout === "floating") return;
    this.setOptimisticSidebarMode(layout);
    void this.sidebar.setDisplayMode(layout);
  };

  private closeTagPickerBeforeRoute(): void {
    if (this.deps.getSidebarState().isTagPickerOpen) {
      this.sidebar.closeTagPicker();
    }
  }

  private emitSearchRouteOpen(shiftKey: boolean): void {
    if (shiftKey) {
      void this.sidebar.openDashboard();
      return;
    }

    this.inputs.events.emitDetached({
      type: "sidebarOpen",
      route: "search",
      mode: "sidebar",
      forceOpen: true,
      queryMode: "search",
    });
  }

  openAskFromFooter = (shiftKey: boolean): void => {
    this.closeTagPickerBeforeRoute();
    this.setSidebarMenuOpen(false);
    const openSummary = this.inputs.phoneShellAdapter?.openSummary;
    if (openSummary) {
      // This sidebar belongs to one content item, and a summary request replaces its open chat or draft.
      if (this.deps.getSidebarState().visitedTabs.has("agent-chat")) {
        this.inputs.events.emitDetached({
          type: "sidebarOpen",
          route: "agent-chat",
          mode: "sidebar",
          forceOpen: true,
        });
        return;
      }
      openSummary();
      return;
    }
    this.sidebar.openAskAI({ shiftKey });
  };

  openSearchFromFooter = (shiftKey: boolean): void => {
    if (shiftKey) {
      this.emitSearchRouteOpen(shiftKey);
      return;
    }

    this.closeTagPickerBeforeRoute();
    this.setSidebarMenuOpen(false);
    this.emitSearchRouteOpen(shiftKey);
  };

  openNotesFromFooter = (): void => {
    this.closeTagPickerBeforeRoute();
    this.setSidebarMenuOpen(false);
    const { phoneShellAdapter } = this.inputs;
    if (phoneShellAdapter?.openNotes != null) {
      phoneShellAdapter.openNotes();
      return;
    }
    this.inputs.events.emitDetached({
      type: "sidebarOpen",
      route: "notes",
      mode: "sidebar",
      forceOpen: true,
    });
  };

  openSettingsFromMenu = (): void => {
    this.closeTagPickerBeforeRoute();
    this.setMoreMenuOpen(false);
    this.setSidebarMenuOpen(false);

    this.inputs.events.emitDetached({
      type: "sidebarOpen",
      route: "settings",
    });
  };

  openReaderFromFooter = (
    readerContent: ReaderSidebarContent | undefined,
  ): void => {
    this.closeTagPickerBeforeRoute();
    this.inputs.events.emitDetached({
      type: "sidebarOpen",
      route: "transcript",
      mode: "sidebar",
      forceOpen: true,
      readerContent,
    });
  };

  handleSavePageClick = (params: {
    shiftKey: boolean;
    isPageSaved: boolean;
    isDeletePendingForCurrentPage: boolean;
  }): void => {
    if (params.shiftKey && !params.isDeletePendingForCurrentPage) {
      this.sidebar.showCurrentWindowTabImportOverlay();
      return;
    }

    if (!params.isPageSaved) {
      this.setSuppressSaveDeleteHover(true);
      void this.sidebar.savePage();
      return;
    }

    if (this.state.suppressSaveDeleteHover) {
      return;
    }

    if (params.isDeletePendingForCurrentPage) {
      this.sidebar.showDeletePageConfirmation();
      return;
    }

    if (this.sidebar.stageCurrentPageDelete()) {
      this.sidebar.showDeletePageConfirmation();
    }
  };

  toggleMoreMenuOrCloseSidebar = (): void => {
    if (this.deps.getSidebarState().mode === "sidebar") {
      void this.sidebar.setMode("default");
    } else {
      this.toggleMoreMenu();
    }
  };

  hideForSession = (): void => {
    this.deps.mobileActionSidebarBridge.postVisibility(
      false,
      "user-preference",
    );
    void this.sidebar.setMode("hidden");
  };

  toggleMobileActionSidebarFromTopBar = (
    isMobileBrowserSidebarHidden: boolean,
  ): void => {
    this.deps.mobileActionSidebarBridge.postVisibility(
      isMobileBrowserSidebarHidden,
      "user-preference",
    );
    void this.sidebar.setMode(
      isMobileBrowserSidebarHidden
        ? this.inputs.shouldUseSideBySideMobileBrowserLayout
          ? "sidebar"
          : "default"
        : "hidden",
    );
  };

  handleDashboardSidebarRouteActivated = (): void => {
    if (this.inputs.useMobileActionBarLayout) {
      void this.sidebar.setMode("sidebar", { force: true });
    }
  };

  handleDashboardSidebarRouteClosed = (): void => {
    if (this.inputs.useMobileActionBarLayout) {
      void this.sidebar.setMode("default");
    }
  };
}
