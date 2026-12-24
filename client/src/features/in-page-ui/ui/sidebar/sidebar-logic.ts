import { Effect, Fiber } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { Logic } from "@app/common/features/core/logic/logic";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import {
  SIDEBAR_MIN_WIDTH,
  type ActionRibbonPointerEvent,
} from "../../utils/sidebar-constants";
import {
  clickActionRibbonButton,
  consumeActionRibbonClickSuppression,
  createActionRibbonReorder,
  endActionRibbonItemPointer,
  finishActionRibbonReorder,
  pointerDownActionRibbonItem,
  pointerMoveActionRibbonItem,
  previewActionRibbonOrder,
  resetActionRibbonReorder,
  startActionRibbonReorder,
  type ActionRibbonClickEvent,
  type ActionRibbonReorderDeps,
} from "./action-ribbon-reorder";
import {
  cancelShortcutSaveRibbonClose,
  cancelSidebarRibbonClose,
  closeSidebarRibbonNow,
  createSidebarRibbonClose,
  revealShortcutSaveRibbon,
  scheduleSidebarRibbonClose,
  type SidebarRibbonCloseDeps,
} from "./sidebar-ribbon-close";
import { saveAskAiDisplayEffect } from "./ask-ai-display-save";
import type { ActionRibbonItemId } from "@app/common/features/users/types";
import { changeSidebarMode } from "./sidebar-mode-change";
import {
  closeSidebarTagPicker,
  requestTagPicker,
  showRequestedTagPickerEffect,
  type SidebarTagPickerDeps,
  type SidebarTagPickerRequest,
} from "./sidebar-tag-picker-request";
import { reportedSidebarWrite } from "./sidebar-write-report";
import {
  isMobileActionSidebarRuntime,
  createSidebarInitialState,
  createSidebarLogicState,
  canSidebarFloat,
} from "./logic-state";
import type { SidebarLogicDeps, SidebarLogicState } from "./logic-state";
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
  listenToPageInteractions,
  openMemexDashboard,
} from "./sidebar-page-actions";
import { updateSidebarHostLayout } from "./sidebar-host-layout";
import {
  clearDraggedImage,
  listenToDraggedImages,
  saveDraggedImage,
  setDraggedImageDropZoneOver,
} from "./sidebar-dragged-image";
import { SidebarViewPlugin } from "./sidebar-view-plugin";
import type { SidebarViewActions } from "./view-logic-types";

export type Mode = "default" | "ribbon" | "sidebar" | "hidden";

export class SidebarLogic extends Logic<
  SidebarLogicDeps,
  SidebarLogicState,
  never,
  { view: SidebarViewPlugin }
> {
  private eventUnsubscribes: (() => void)[] = [];
  private connected = false;
  private hasConnected = false;
  private connectionRequest: LatestRequest | null = null;
  private connectionSignal = this.signal;
  private tagPicker: SidebarTagPickerRequest = { pending: null };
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
    await this.executeTask("enableAutoMode", () =>
      enableAutoModeAndReload(this.deps),
    );
  }

  /**
   * Rule W: each call starts its own write, and the end of the sidebar does not
   * stop it. The task only shows its state. The caller gets its result.
   */
  private trackWrite<A>(
    name:
      | "confirmPageDelete"
      | "openDashboard"
      | "saveDraggedImage"
      | "savePage"
      | "toggleTheme",
    write: () => Promise<A>,
  ): Promise<A> {
    const showState = (running: Fiber.Fiber<A, unknown>) =>
      this.executeTask(name, () => Fiber.join(running).pipe(Effect.asVoid));
    return runBoundaryEffect(
      Effect.gen(function* () {
        const running = yield* Effect.forkDetach(
          Effect.tryPromise({ try: write, catch: (error) => error }),
          { startImmediately: true },
        );
        yield* Effect.promise(() => showState(running));
        return yield* Fiber.join(running);
      }),
    );
  }

  constructor(deps: SidebarLogicDeps) {
    const initialState = createSidebarLogicState(deps);
    super({
      deps,
      initialState,
      plugins: {
        view: () =>
          new SidebarViewPlugin({
            initial: { inputs: deps.initialInputs, sidebarState: initialState },
            getInputs: () => this.currentInputs,
            getSidebarState: () => this.state,
            subscribeToSidebar: (listener) => this.subscribe(listener),
            getActions: () => this.viewActions(),
            mobileActionSidebarBridge: deps.services.mobileActionSidebarBridge,
          }),
      },
    });
  }

  private viewActions(): SidebarViewActions {
    return {
      setMode: this.setMode,
      scheduleRibbonClose: this.scheduleRibbonClose,
      cancelRibbonClose: this.cancelRibbonClose,
      openTagPicker: this.openTagPicker,
      closeTagPicker: this.closeTagPicker,
      openAutoTaggingManager: this.openAutoTaggingManager,
      openAskAI: this.openAskAI,
      openDashboard: this.openDashboard,
      setAskAiDisplay: this.setAskAiDisplay,
      setDisplayMode: this.setDisplayMode,
      setDefaultHighlightColor: this.setDefaultHighlightColor,
      savePage: this.savePage,
      stageCurrentPageDelete: this.stageCurrentPageDelete,
      showDeletePageConfirmation: this.showDeletePageConfirmation,
      showCurrentWindowTabImportOverlay: this.showCurrentWindowTabImportOverlay,
    };
  }

  private reorderDeps(): ActionRibbonReorderDeps {
    return {
      signal: this.signal,
      reorder: this.actionRibbonReorder,
      setState: this.access.setState,
      cancelRibbonClose: this.cancelRibbonClose,
      bgModules: this.deps.bgModules,
      globalLogic: this.deps.globalLogic,
      logger: this.deps.services.logger,
    };
  }

  startActionRibbonReorder = () => {
    startActionRibbonReorder(this.reorderDeps());
  };

  clickActionRibbonButton = <ClickEvent extends ActionRibbonClickEvent>(
    event: ClickEvent,
    onClick: (event: ClickEvent) => void,
  ) => clickActionRibbonButton(this.actionRibbonReorder, event, onClick);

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

  openDashboard = () =>
    this.trackWrite("openDashboard", () =>
      openMemexDashboard(this.deps.bgModules),
    );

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
    this.plugins.view.start();
  }

  protected onInputsChange(previous: SidebarLogicDeps["initialInputs"]): void {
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
    this.plugins.view.handleInputsChange();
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
    this.tagPicker.pending = null;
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

  savePage = (): Promise<boolean> =>
    this.trackWrite("savePage", () => this.deps.globalLogic.savePage());

  showCurrentWindowTabImportOverlay = (): void => {
    this.deps.globalLogic.showCurrentWindowTabImportOverlay();
  };

  toggleAutoHighlightMode = (): void => {
    this.currentInputs.events.emitDetached({
      type: "autoHighlightModeToggleRequested",
    });
  };

  setDefaultHighlightColor = async (colorId: number): Promise<void> => {
    await runBoundaryEffect(
      reportedSidebarWrite(this.deps, {
        write: () =>
          this.deps.globalLogic.plugins.settings.updateHighlightDefaultColorLocal(
            colorId,
          ),
        context: "sidebar-save-default-highlight-color",
        message: "Could not save the default highlight color.",
      }).pipe(Effect.ignore),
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

  confirmPageDelete = (): Promise<boolean> =>
    this.trackWrite("confirmPageDelete", () =>
      this.deps.globalLogic.confirmPageDelete(),
    );

  toggleTheme = () =>
    this.trackWrite("toggleTheme", () =>
      this.deps.globalLogic.toggleColorTheme(),
    );

  private tagPickerDeps(): SidebarTagPickerDeps & { signal: AbortSignal } {
    return {
      ...this.access,
      signal: this.connectionSignal,
      tagPicker: this.tagPicker,
      ribbonClose: this.ribbonClose,
      globalLogic: this.deps.globalLogic,
      setMode: this.setMode,
    };
  }

  openTagPicker = async (options?: { targetElement?: HTMLElement }) => {
    const deps = this.tagPickerDeps();
    requestTagPicker(deps, options);
    const signal = this.signal;
    await this.executeTask("openTagPicker", () =>
      showRequestedTagPickerEffect(deps, signal),
    );
  };

  closeTagPicker = (options?: { keepRibbonOpen?: boolean }) => {
    closeSidebarTagPicker(this.tagPickerDeps(), options);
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

  clearDraggedImageUrl = () => {
    clearDraggedImage(this.access);
  };

  setDraggedImageDropZoneOver = (isOver: boolean) => {
    setDraggedImageDropZoneOver(this.access, isOver);
  };

  saveDraggedImage = (fallbackImageUrl?: string | null) =>
    this.trackWrite("saveDraggedImage", () =>
      saveDraggedImage(
        { ...this.access, globalLogic: this.deps.globalLogic },
        fallbackImageUrl,
      ),
    );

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
    const deps = this.uiEventDeps(signal);
    this.eventUnsubscribes.push(
      listenToDraggedImages(this.access),
      listenToPageInteractions(this.deps.bgModules),
      this.currentInputs.events.listen((event) =>
        handleSidebarUIEvent(deps, event),
      ),
    );
  };
}
