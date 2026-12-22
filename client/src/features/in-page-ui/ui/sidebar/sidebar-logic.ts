import { Logic } from "@app/common/features/core/logic/logic";
import type { TaskState } from "@app/common/features/core/logic/logic";
import { LatestRequest } from "@/features/cancellation/latest-request";
import { sleep } from "@/utils/sleep";
import {
  SIDEBAR_MIN_WIDTH,
  type ActionRibbonPointerEvent,
} from "./sidebar-constants";
import {
  consumeActionRibbonClickSuppression,
  createActionRibbonReorder,
  endActionRibbonItemPointer,
  finishActionRibbonReorder,
  pointerDownActionRibbonItem,
  pointerMoveActionRibbonItem,
  previewActionRibbonOrder,
  resetActionRibbonReorder,
  startActionRibbonReorder,
  type ActionRibbonReorderDeps,
} from "./action-ribbon-reorder";
import {
  cancelShortcutSaveRibbonClose,
  cancelSidebarRibbonClose,
  closeSidebarRibbonNow,
  createSidebarRibbonClose,
  getRibbonRestoreMode,
  revealShortcutSaveRibbon,
  scheduleSidebarRibbonClose,
  type SidebarRibbonCloseDeps,
} from "./sidebar-ribbon-close";
import { saveAskAiDisplayEffect } from "./ask-ai-display-save";
import type { ActionRibbonItemId } from "@app/common/features/users/types";
import { changeSidebarMode } from "./sidebar-mode-change";
import {
  isMobileActionSidebarRuntime,
  createSidebarInitialState,
  createSidebarTaskInitialState,
  canSidebarFloat,
} from "./logic-state";
import type {
  SidebarLogicState,
  SidebarLogicDependencies,
} from "./logic-state";
import {
  createSidebarDashboardQueue,
  resetSidebarDashboardQueue,
} from "./sidebar-dashboard-events";
import {
  cleanupSidebarResize,
  createSidebarResizeFrame,
  resizeSidebarFromKeyboard,
  resizeSidebarFromTouch,
  resizeSidebarToClientX,
  startSidebarResize,
  stopSidebarResize,
  type SidebarResizeDeps,
} from "./sidebar-resize";
import {
  handleSidebarUIEvent,
  requestAskAI,
  type SidebarUIEventDeps,
} from "./sidebar-ui-events";
import {
  getSidebarModeConfig,
  saveSidebarDisplayMode,
  syncSidebarDisplayModeFromSettings,
  type SidebarDisplayModeDeps,
} from "./sidebar-display-mode";
import {
  enableAutoModeAndReload,
  grantAutoUpdatePermission,
  openMemexDashboard,
} from "./sidebar-page-actions";
import { updateSidebarHostLayout } from "./sidebar-host-layout";
import {
  clearDraggedImage,
  followDraggedImage,
  saveDraggedImage,
  setDraggedImageDropZoneOver,
} from "./sidebar-dragged-image";

export type Mode = "default" | "ribbon" | "sidebar" | "hidden";

export type SidebarHostLayoutUpdate = {
  displayMode: "overlay" | "sidepanel";
  width?: number;
  sidebarMode: Mode;
};

type SidebarLogicInputs = Omit<
  SidebarLogicDependencies,
  "services" | "globalLogic" | "bgModules" | "storage" | "globalState"
> & {
  /** The global page load state, subscribed by the component: a page reload disconnects the sidebar. */
  loadState: TaskState;
};

type SidebarLogicDeps = Pick<
  SidebarLogicDependencies,
  "services" | "globalLogic" | "bgModules" | "storage"
> & {
  initialInputs: SidebarLogicInputs;
};

export class SidebarLogic extends Logic<SidebarLogicDeps, SidebarLogicState> {
  private eventUnsubscribes: (() => void)[] = [];
  private connected = false;
  private hasConnected = false;
  private connectionRequest: LatestRequest | null = null;
  private connectionSignal = this.signal;
  private pendingTagPickerRequest: {
    targetElement?: HTMLElement;
    signal: AbortSignal;
  } | null = null;
  private ribbonClose = createSidebarRibbonClose();
  private resizeFrame = createSidebarResizeFrame();
  private dashboardQueue = createSidebarDashboardQueue();
  private actionRibbonReorder = createActionRibbonReorder();
  private shouldReinitializeAfterLoad = false;
  private lastNotifiedMobileActionSidebarHidden: boolean | null = null;
  private configuredSidebarMode: {
    mode: "sideBySide" | "overlay" | undefined;
  } = { mode: undefined };
  private readonly access = {
    getState: () => this.state,
    setState: (patch: Partial<SidebarLogicState>) => this.setState(patch),
    getInputs: () => this.currentInputs,
  };

  /** Set while a request to open the sidebar floating is on its way to setMode. */
  private floatNextOpen = false;

  private displayModeDeps(): SidebarDisplayModeDeps {
    return {
      ...this.access,
      configured: this.configuredSidebarMode,
      globalLogic: this.deps.globalLogic,
      bgModules: this.deps.bgModules,
    };
  }

  async enableAutoMode(): Promise<void> {
    const enableAutoMode = enableAutoModeAndReload(this.deps.services);
    await this.executeTask("enableAutoMode", async () => {
      await enableAutoMode;
    });
    await enableAutoMode;
  }

  constructor(deps: SidebarLogicDeps) {
    super({
      deps,
      initialState: {
        ...createSidebarInitialState({
          ...deps,
          ...deps.initialInputs,
        }),
        ...createSidebarTaskInitialState(),
      },
    });
  }

  private reorderDeps(): ActionRibbonReorderDeps {
    return {
      reorder: this.actionRibbonReorder,
      setState: this.access.setState,
      cancelRibbonClose: this.cancelRibbonClose,
      bgModules: this.deps.bgModules,
      logger: this.deps.services.logger,
    };
  }

  startActionRibbonReorder = () => {
    startActionRibbonReorder(this.reorderDeps());
  };

  clickActionRibbonButton = <
    ClickEvent extends {
      preventDefault(): void;
      stopPropagation(): void;
    },
  >(
    event: ClickEvent,
    onClick: (event: ClickEvent) => void,
  ): void => {
    if (this.consumeActionRibbonClickSuppression()) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }

    event.stopPropagation();
    onClick(event);
  };

  consumeActionRibbonClickSuppression = () =>
    consumeActionRibbonClickSuppression(this.actionRibbonReorder);

  previewActionRibbonOrder = (
    currentOrder: ActionRibbonItemId[],
    visibleOrder: ActionRibbonItemId[],
  ) => {
    previewActionRibbonOrder(this.reorderDeps(), currentOrder, visibleOrder);
  };

  pointerDownActionRibbonItem = (
    event: ActionRibbonPointerEvent,
    itemId: ActionRibbonItemId,
    fullOrder: ActionRibbonItemId[],
    visibleOrder: ActionRibbonItemId[],
  ) => {
    pointerDownActionRibbonItem(this.actionRibbonReorder, {
      event,
      itemId,
      fullOrder,
      visibleOrder,
    });
  };

  pointerMoveActionRibbonItem = (event: ActionRibbonPointerEvent) => {
    pointerMoveActionRibbonItem(this.reorderDeps(), event);
  };

  endActionRibbonItemPointer = (event: ActionRibbonPointerEvent) => {
    endActionRibbonItemPointer(this.reorderDeps(), event);
  };

  finishActionRibbonReorder = () =>
    finishActionRibbonReorder(this.reorderDeps());

  openDashboard = async () => {
    const openDashboard = openMemexDashboard(this.deps.bgModules);
    await this.executeTask("openDashboard", async () => {
      await openDashboard;
    });
    await openDashboard;
  };

  openAskAI = (options?: { shiftKey?: boolean }) => {
    requestAskAI(
      { globalLogic: this.deps.globalLogic, events: this.currentInputs.events },
      options,
    );
  };

  /** Moves the open sidebar to the chosen display and remembers it on this device. */
  setAskAiDisplay = (display: "floating" | "sidebar"): Promise<void> =>
    this.executeTask("setAskAiDisplay", () => {
      const wasFloating = this.state.isFloating;
      this.setState({ isFloating: display === "floating" });
      return saveAskAiDisplayEffect(this.deps, display, () =>
        this.setState({ isFloating: wasFloating }),
      );
    });

  connect = ({ resetState = false }: { resetState?: boolean } = {}): void => {
    if (this.signal.aborted || this.connected) {
      return;
    }
    this.connected = true;
    this.connectionRequest = new LatestRequest(this.signal);
    this.connectionSignal = this.connectionRequest.start();
    const firstConnection = !this.hasConnected;
    this.hasConnected = true;
    if (firstConnection || resetState) {
      this.setState(
        createSidebarInitialState({
          ...this.deps,
          ...this.currentInputs,
        }),
      );
      this.configuredSidebarMode.mode = getSidebarModeConfig(
        this.deps.globalLogic,
      )?.mode;
    }
    this.deps.globalLogic.setSidebarOpen(this.state.mode === "sidebar");
    // A host that lays out the sidebar itself (the reader) gets its layout
    // from the rendered sidebar, which knows whether it overlays the page.
    if (!this.currentInputs.onHostLayoutUpdate) {
      this.updateHostLayout(
        firstConnection || resetState ? "sidepanel" : this.state.displayMode,
        this.state.width ?? SIDEBAR_MIN_WIDTH,
      );
    }
    this.setupEventListeners();
    if (firstConnection || resetState) {
      this.currentInputs.onInitialized?.();
    }
  };

  protected async onInitialize(): Promise<void> {
    this.setState({ initialDashboardEventBatch: undefined });
    this.connect();
    this.syncConnectionWithLoadState();
    this.registerCleanup(
      this.deps.globalLogic.plugins.settings.subscribe(() =>
        syncSidebarDisplayModeFromSettings(this.displayModeDeps()),
      ),
    );
    syncSidebarDisplayModeFromSettings(this.displayModeDeps());
    this.registerCleanup(
      this.subscribe(() => this.notifyMobileActionSidebarHidden()),
    );
    this.notifyMobileActionSidebarHidden();
  }

  protected onInputsChange(previous: SidebarLogicInputs): void {
    const current = this.currentInputs;
    if (
      previous.loadState !== current.loadState ||
      previous.suppressLoadStateReinitialize !==
        current.suppressLoadStateReinitialize
    ) {
      this.syncConnectionWithLoadState();
    }
    if (
      previous.onMobileActionSidebarHiddenChange !==
      current.onMobileActionSidebarHiddenChange
    ) {
      this.notifyMobileActionSidebarHidden({ force: true });
    } else if (previous.renderMode !== current.renderMode) {
      this.notifyMobileActionSidebarHidden();
    }
  }

  private syncConnectionWithLoadState(): void {
    if (this.currentInputs.suppressLoadStateReinitialize) {
      return;
    }

    const { loadState } = this.currentInputs;
    if (loadState === "running") {
      this.shouldReinitializeAfterLoad = true;
      this.disconnect();
    } else if (loadState === "success" && this.shouldReinitializeAfterLoad) {
      this.shouldReinitializeAfterLoad = false;
      this.connect({ resetState: true });
    }
  }

  private notifyMobileActionSidebarHidden({
    force = false,
  }: { force?: boolean } = {}): void {
    const isHidden =
      this.currentInputs.renderMode === "mobile-browser" &&
      this.state.mode === "hidden";
    if (!force && this.lastNotifiedMobileActionSidebarHidden === isHidden) {
      return;
    }
    this.lastNotifiedMobileActionSidebarHidden = isHidden;
    this.currentInputs.onMobileActionSidebarHiddenChange?.(isHidden);
  }

  grantAutoUpdatePermission = (): Promise<void> =>
    grantAutoUpdatePermission(this.deps);

  protected async onCleanup() {
    this.disconnect();
  }

  disconnect = (): void => {
    if (!this.connected) {
      return;
    }
    this.connected = false;
    this.connectionRequest?.cancel();
    this.connectionRequest = null;
    this.pendingTagPickerRequest = null;
    this.cancelRibbonClose();
    cancelShortcutSaveRibbonClose(this.ribbonClose);
    cleanupSidebarResize(this.resizeDeps());
    resetSidebarDashboardQueue(this.dashboardQueue);
    this.setState({ initialDashboardEventBatch: undefined });
    resetActionRibbonReorder(this.actionRibbonReorder);
    this.deps.globalLogic.setSidebarOpen(false);
    this.updateHostLayout("overlay", SIDEBAR_MIN_WIDTH);
    for (const unsubscribe of this.eventUnsubscribes) {
      unsubscribe();
    }
    this.eventUnsubscribes = [];
    document.removeEventListener(
      "dragstart",
      this.handleDocumentDragStart,
      true,
    );
    document.removeEventListener("dragend", this.clearDraggedImageUrl, true);
  };

  updateHostLayout = (displayMode: "overlay" | "sidepanel", width?: number) => {
    updateSidebarHostLayout({
      inputs: this.currentInputs,
      state: this.state,
      displayMode,
      width,
    });
  };

  private resizeDeps(): SidebarResizeDeps {
    return {
      ...this.access,
      frame: this.resizeFrame,
      globalLogic: this.deps.globalLogic,
      listeners: {
        resize: this.resize,
        resizeTouch: this.resizeTouch,
        stopResizing: this.stopResizing,
      },
    };
  }

  resize = (e: MouseEvent) => {
    resizeSidebarToClientX(this.resizeDeps(), e.clientX);
  };

  resizeTouch = (e: TouchEvent) => {
    resizeSidebarFromTouch(this.resizeDeps(), e);
  };

  stopResizing = () => stopSidebarResize(this.resizeDeps());

  resizeFromKeyboard = (event: { key: string; preventDefault(): void }) => {
    resizeSidebarFromKeyboard(this.resizeDeps(), event);
  };

  startResizing = () => {
    startSidebarResize(this.resizeDeps());
  };

  setMode = (
    mode: Mode,
    options?: {
      force?: boolean;
      state?: Pick<SidebarLogicState, "initialDashboardEventBatch">;
    },
  ) =>
    changeSidebarMode(
      {
        ...this.access,
        ribbonClose: this.ribbonClose,
        globalLogic: this.deps.globalLogic,
        bgModules: this.deps.bgModules,
        floatNextOpen: () => this.floatNextOpen,
      },
      mode,
      options,
    );

  private ribbonCloseDeps(): SidebarRibbonCloseDeps & { signal: AbortSignal } {
    return {
      ...this.access,
      signal: this.connectionSignal,
      ribbonClose: this.ribbonClose,
      globalLogic: this.deps.globalLogic,
      setMode: this.setMode,
      closeTagPicker: this.closeTagPicker,
    };
  }

  scheduleRibbonClose = () => {
    scheduleSidebarRibbonClose(this.ribbonCloseDeps());
  };

  cancelRibbonClose = () => {
    cancelSidebarRibbonClose(this.ribbonClose);
  };

  private revealShortcutSaveRibbon = (previousMode: Mode) =>
    revealShortcutSaveRibbon(this.ribbonCloseDeps(), previousMode);

  closeRibbonImmediately = () => {
    closeSidebarRibbonNow(this.ribbonCloseDeps());
  };

  setDisplayMode = (mode: "sideBySide" | "overlay") =>
    saveSidebarDisplayMode(this.displayModeDeps(), mode);

  setHelpIframeOpen = (isOpen: boolean) => {
    this.setState({ isHelpIframeOpen: isOpen });
  };

  savePage = async (): Promise<boolean> => {
    const savePage = this.deps.globalLogic.savePage();
    await this.executeTask("savePage", async () => {
      await savePage;
    });
    return savePage;
  };

  showCurrentWindowTabImportOverlay = (): void => {
    this.deps.globalLogic.showCurrentWindowTabImportOverlay();
  };

  toggleAutoHighlightMode = (): void => {
    this.currentInputs.events.emitDetached({
      type: "autoHighlightModeToggleRequested",
    });
  };

  setDefaultHighlightColor = async (colorId: number): Promise<void> => {
    await this.deps.globalLogic.plugins.settings.updateHighlightDefaultColorLocal(
      colorId,
    );
  };

  stageCurrentPageDelete = (): boolean => {
    return this.deps.globalLogic.stageCurrentPageDelete();
  };

  showDeletePageConfirmation = (): boolean => {
    return this.deps.globalLogic.showDeletePageConfirmation();
  };

  cancelPageDelete = (): void => {
    this.deps.globalLogic.cancelPageDelete();
  };

  confirmPageDelete = async (): Promise<boolean> => {
    const deletion = this.deps.globalLogic.confirmPageDelete();
    await this.executeTask("confirmPageDelete", async () => {
      await deletion;
    });
    return deletion;
  };

  toggleTheme = async () => {
    const toggle = this.deps.globalLogic.toggleColorTheme();
    await this.executeTask("toggleTheme", async () => {
      await toggle;
    });
    await toggle;
  };

  openTagPicker = async (options?: { targetElement?: HTMLElement }) => {
    this.pendingTagPickerRequest = {
      targetElement: options?.targetElement,
      signal: this.connectionSignal,
    };
    if (
      this.state.mode === "default" &&
      !this.deps.globalLogic.state.isMobile
    ) {
      this.setMode("ribbon");
    }
    await this.executeTask("openTagPicker", async () => {
      await sleep(0);
      const request = this.pendingTagPickerRequest;
      if (request == null || request.signal.aborted) {
        return;
      }
      this.setState({
        isTagPickerOpen: true,
        tagPickerTargetElement: request.targetElement,
      });
    });
  };

  closeTagPicker = (options?: { keepRibbonOpen?: boolean }) => {
    this.pendingTagPickerRequest = null;
    this.setState({
      isTagPickerOpen: false,
      tagPickerTargetElement: undefined,
    });
    if (
      !options?.keepRibbonOpen &&
      this.state.mode === "ribbon" &&
      !this.deps.globalLogic.state.isMobile
    ) {
      this.setMode(getRibbonRestoreMode(this.ribbonClose));
    }
  };

  openAutoTaggingManager = () => {
    this.setState({
      isAutoTaggingManagerOpen: true,
      isTagPickerOpen: false,
      tagPickerTargetElement: undefined,
    });
  };

  closeAutoTaggingManager = () => {
    this.setState({ isAutoTaggingManagerOpen: false });
  };

  private handleDocumentDragStart = (event: DragEvent) => {
    followDraggedImage(this.access, event);
  };

  clearDraggedImageUrl = () => {
    clearDraggedImage(this.access);
  };

  setDraggedImageDropZoneOver = (isOver: boolean) => {
    setDraggedImageDropZoneOver(this.access, isOver);
  };

  saveDraggedImage = async (fallbackImageUrl?: string | null) => {
    const saveImage = saveDraggedImage(
      { ...this.access, globalLogic: this.deps.globalLogic },
      fallbackImageUrl,
    );
    await this.executeTask("saveDraggedImage", async () => {
      await saveImage;
    });
    await saveImage;
  };

  private uiEventDeps(signal: AbortSignal): SidebarUIEventDeps {
    return {
      ...this.access,
      signal,
      queue: this.dashboardQueue,
      agentChatProviderGate: new LatestRequest(signal),
      globalLogic: this.deps.globalLogic,
      bgModules: this.deps.bgModules,
      setMode: this.setMode,
      openTagPicker: this.openTagPicker,
      setDisplayMode: this.setDisplayMode,
      savePage: this.savePage,
      revealShortcutSaveRibbon: this.revealShortcutSaveRibbon,
      openDashboard: this.openDashboard,
      canFloat: () => canSidebarFloat({ ...this.deps, ...this.currentInputs }),
      setFloatNextOpen: (floatNextOpen) => {
        this.floatNextOpen = floatNextOpen;
      },
      isMobileActionSidebarRuntime: () =>
        isMobileActionSidebarRuntime({ ...this.deps, ...this.currentInputs }),
    };
  }

  private setupEventListeners = () => {
    const signal = this.connectionSignal;
    for (const unsubscribe of this.eventUnsubscribes) {
      unsubscribe();
    }
    this.eventUnsubscribes = [];
    document.addEventListener("dragstart", this.handleDocumentDragStart, true);
    document.addEventListener("dragend", this.clearDraggedImageUrl, true);

    this.eventUnsubscribes.push(
      this.deps.bgModules.pageInteractions.events.listen((data) => {
        switch (data.type) {
          case "pageInfo":
            break;
          case "tags":
            break;
          default:
            break;
        }
      }),
    );

    const deps = this.uiEventDeps(signal);
    this.eventUnsubscribes.push(
      this.currentInputs.events.listen((event) =>
        handleSidebarUIEvent(deps, event),
      ),
    );
  };
}
