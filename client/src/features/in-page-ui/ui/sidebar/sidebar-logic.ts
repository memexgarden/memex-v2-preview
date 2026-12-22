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
import { getMemexUrl } from "@/utils/memex-url-utils";
import { saveAskAiDisplayEffect } from "./ask-ai-display-save";
import {
  resolveCurrentContentEntity,
  resolveUserLibraryIdByAnyId,
} from "@/ui-scripts/content-entity-cache";
import { buildAskAiOpenEvent, canCustomizeAskAI } from "./sidebar-open-request";
import { getImageUrlFromDragEvent } from "./dragged-image-url";
import type {
  ActionRibbonItemId,
  SidebarModeLocalConfig,
} from "@app/common/features/users/types";
import { AUTO_MODE_STORAGE_KEY } from "@/features/in-page-ui/storage/auto-mode";
import { preloadSettingsUI } from "@/features/settings/preload-ui";
import { preloadSidebarDashboard } from "./dashboard-surface";
import {
  hasImageSaveRemoteInterface,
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
  type SidebarUIEventDeps,
} from "./sidebar-ui-events";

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

export class SidebarLogic extends Logic<
  Pick<
    SidebarLogicDependencies,
    "services" | "globalLogic" | "bgModules" | "storage"
  > & {
    initialInputs: SidebarLogicInputs;
  },
  SidebarLogicState
> {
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
  private lastConfiguredSidebarMode: "sideBySide" | "overlay" | undefined =
    undefined;

  /** Set while a request to open the sidebar floating is on its way to setMode. */
  private floatNextOpen = false;

  private getSidebarModeConfig(): Partial<SidebarModeLocalConfig> | undefined {
    return this.deps.globalLogic.plugins.settings.state.settings?.inpageUi?.find(
      (item) => item.id === "sidebarMode",
    )?.localConfig as Partial<SidebarModeLocalConfig> | undefined;
  }

  private getConfiguredSidebarMode(): "sideBySide" | "overlay" | undefined {
    return this.getSidebarModeConfig()?.mode;
  }

  private syncDisplayModeFromSettings(): void {
    if (this.currentInputs.onHostLayoutUpdate) return;
    const configuredMode = this.getConfiguredSidebarMode();
    if (configuredMode === this.lastConfiguredSidebarMode) {
      return;
    }
    this.lastConfiguredSidebarMode = configuredMode;
    const effectiveMode =
      configuredMode ?? this.currentInputs.defaultSidebarMode ?? "overlay";
    const nextDisplayMode =
      effectiveMode === "sideBySide" ? "sidepanel" : "overlay";
    if (this.state.displayMode !== nextDisplayMode) {
      this.setState({ displayMode: nextDisplayMode });
    }
  }

  async enableAutoMode(): Promise<void> {
    const enableAutoMode = (async () => {
      await this.deps.services.localStorage.setItem(
        AUTO_MODE_STORAGE_KEY,
        "true",
      );
      // oxlint-disable-next-line architecture/logic-signal -- Rule W: the person turned on auto mode, and the reload applies it also when the sidebar closed meanwhile.
      window.location.reload();
    })();
    await this.executeTask("enableAutoMode", async () => {
      await enableAutoMode;
    });
    await enableAutoMode;
  }

  constructor(
    deps: Pick<
      SidebarLogicDependencies,
      "services" | "globalLogic" | "bgModules" | "storage"
    > & {
      initialInputs: SidebarLogicInputs;
    },
  ) {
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
      setState: (patch) => this.setState(patch),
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
    const openDashboard = (async () => {
      const dashboardUrl = getMemexUrl("/dashboard");

      if (this.deps.bgModules.webExtension?.openTab) {
        await this.deps.bgModules.webExtension.openTab({
          url: dashboardUrl,
        });
        return;
      }

      // oxlint-disable-next-line architecture/logic-signal -- Rule W: the person asked to open the Dashboard, and no wait comes before this call on this path.
      window.open(dashboardUrl, "_blank", "noopener,noreferrer");
    })();
    await this.executeTask("openDashboard", async () => {
      await openDashboard;
    });
    await openDashboard;
  };

  openAskAI = (options?: { shiftKey?: boolean }) => {
    const currentContentEntity = resolveCurrentContentEntity(
      this.deps.globalLogic.state,
    );
    const currentContentEntityId =
      resolveUserLibraryIdByAnyId(
        this.deps.globalLogic.state,
        currentContentEntity?.id,
      ) ?? currentContentEntity?.id;
    this.currentInputs.events.emitDetached(
      buildAskAiOpenEvent({
        currentContentEntityId,
        customizeBeforeSending:
          options?.shiftKey === true &&
          canCustomizeAskAI(this.deps.globalLogic.state.user),
        floating: this.getSidebarModeConfig()?.askAiDisplay !== "sidebar",
      }),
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
      this.lastConfiguredSidebarMode = this.getConfiguredSidebarMode();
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

  private blurActiveElement() {
    const activeEditor = this.deps.globalLogic.getActiveEditor();
    if (activeEditor) {
      activeEditor.onBlur();
    }

    if (this.currentInputs.shadowRoot?.activeElement instanceof HTMLElement) {
      this.currentInputs.shadowRoot.activeElement.blur();
    }
  }

  protected async onInitialize(): Promise<void> {
    this.setState({ initialDashboardEventBatch: undefined });
    this.connect();
    this.syncConnectionWithLoadState();
    this.registerCleanup(
      this.deps.globalLogic.plugins.settings.subscribe(() =>
        this.syncDisplayModeFromSettings(),
      ),
    );
    this.syncDisplayModeFromSettings();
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

  grantAutoUpdatePermission = async (): Promise<void> => {
    try {
      await this.deps.bgModules.onboarding.requestAutoUpdatePermission();
    } catch (e) {
      if (
        e instanceof Error &&
        e.message.includes("Extension context invalidated")
      ) {
        // Ignore silently
      } else {
        throw e;
      }
    }
    // oxlint-disable-next-line architecture/logic-signal -- Rule W: the person granted the permission, so its request card hides also when the sidebar closed meanwhile.
    this.deps.globalLogic.setPermissionRequestVisible(false);
  };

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
    if (
      this.currentInputs.hostEnvironment === "obsidian" ||
      this.currentInputs.hostEnvironment === "obsidian-embed"
    ) {
      return;
    }

    if (this.currentInputs.onHostLayoutUpdate) {
      this.currentInputs.onHostLayoutUpdate({
        displayMode,
        width,
        sidebarMode: this.state.mode,
      });
      return;
    }

    const isSideBySide = displayMode === "sidepanel";
    const html = document.documentElement;

    if (this.state.mode === "sidebar") {
      const existingWidth = Number.parseFloat(
        html.style.getPropertyValue("--memex-sidebar-width"),
      );
      const totalWidth =
        width ??
        this.state.width ??
        (Number.isFinite(existingWidth) ? existingWidth : SIDEBAR_MIN_WIDTH);
      html.style.setProperty("--memex-sidebar-width", `${totalWidth}px`);
    } else {
      html.style.removeProperty("--memex-sidebar-width");
    }

    if (isSideBySide && this.state.mode === "sidebar") {
      html.classList.add("memex-side-by-side");
    } else {
      html.classList.remove("memex-side-by-side");
    }
  };

  private resizeDeps(): SidebarResizeDeps {
    return {
      frame: this.resizeFrame,
      globalLogic: this.deps.globalLogic,
      getState: () => this.state,
      setState: (patch) => this.setState(patch),
      getInputs: () => this.currentInputs,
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

  setMode = async (
    mode: Mode,
    options?: {
      force?: boolean;
      state?: Pick<SidebarLogicState, "initialDashboardEventBatch">;
    },
  ) => {
    const wasSidebar = this.state.mode === "sidebar";
    this.cancelRibbonClose();

    const isMobile = this.deps.globalLogic.state.isMobile;
    const finalMode = mode === "default" && isMobile ? "ribbon" : mode;
    if (finalMode === "ribbon") {
      preloadSettingsUI(this.deps.bgModules.errorHandling);
      preloadSidebarDashboard(this.deps.bgModules.errorHandling);
    } else {
      cancelShortcutSaveRibbonClose(this.ribbonClose);
    }

    this.setState({
      mode: finalMode,
      hasSidebarBeenOpened:
        this.state.hasSidebarBeenOpened || finalMode === "sidebar",
      ...(finalMode === "sidebar" && !wasSidebar
        ? { isFloating: this.floatNextOpen }
        : {}),
      ...(finalMode !== "sidebar" && this.state.setForceOpen
        ? { setForceOpen: false }
        : {}),
      ...options?.state,
    });
    this.deps.globalLogic.setSidebarOpen(finalMode === "sidebar");
    if (finalMode !== "sidebar") {
      this.blurActiveElement();
      if (wasSidebar) {
        this.currentInputs.events.emitDetached({ type: "sidebarClose" });
      }
    }
  };

  private ribbonCloseDeps(): SidebarRibbonCloseDeps & { signal: AbortSignal } {
    return {
      signal: this.connectionSignal,
      ribbonClose: this.ribbonClose,
      globalLogic: this.deps.globalLogic,
      getState: () => this.state,
      getInputs: () => this.currentInputs,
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

  setDisplayMode = async (mode: "sideBySide" | "overlay") => {
    this.lastConfiguredSidebarMode = mode;
    this.setState({
      displayMode: mode === "sideBySide" ? "sidepanel" : "overlay",
    });
    // Reader layout belongs to this reader, not to the extension's settings.
    if (this.currentInputs.onHostLayoutUpdate) return;
    try {
      await this.deps.globalLogic.plugins.settings.updateSidebarModeLocalConfig(
        {
          mode,
        },
      );
    } catch (error) {
      // oxlint-disable-next-line architecture/logic-signal -- diagnostic log: a failed save of the display mode is reported also when the page has closed.
      this.deps.bgModules.errorHandling.events.emitDetached({
        type: "captureError",
        error,
        options: {
          context: "sidebar-set-display-mode",
          errorClass: "red",
        },
      });
      // oxlint-disable-next-line architecture/logic-signal -- Rule W: the person's display mode was not saved, and the person is told also when the sidebar closed meanwhile.
      this.deps.globalLogic.events.emitDetached({
        type: "showError",
        errorCategory: "red",
        message: "Could not save sidebar display mode.",
      });
    }
  };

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
    const imageUrl = getImageUrlFromDragEvent(event);
    if (!imageUrl) {
      this.clearDraggedImageUrl();
      return;
    }

    this.setState({
      draggedImageUrl: imageUrl,
      isDraggedImageOverDropZone: false,
    });
  };

  clearDraggedImageUrl = () => {
    if (
      this.state.draggedImageUrl == null &&
      !this.state.isDraggedImageOverDropZone
    ) {
      return;
    }

    this.setState({
      draggedImageUrl: undefined,
      isDraggedImageOverDropZone: false,
    });
  };

  setDraggedImageDropZoneOver = (isOver: boolean) => {
    if (this.state.isDraggedImageOverDropZone === isOver) {
      return;
    }

    this.setState({ isDraggedImageOverDropZone: isOver });
  };

  saveDraggedImage = async (fallbackImageUrl?: string | null) => {
    const saveImage = (async () => {
      const imageUrl = this.state.draggedImageUrl ?? fallbackImageUrl;
      this.clearDraggedImageUrl();

      if (!imageUrl) {
        return;
      }

      const { remoteInterface } = this.deps.globalLogic;
      if (!hasImageSaveRemoteInterface(remoteInterface)) {
        throw new Error("Image save is not available in this UI runtime");
      }

      await remoteInterface.contextMenu.saveImage({
        imageUrl,
      });
    })();
    await this.executeTask("saveDraggedImage", async () => {
      await saveImage;
    });
    await saveImage;
  };

  private uiEventDeps(signal: AbortSignal): SidebarUIEventDeps {
    return {
      signal,
      queue: this.dashboardQueue,
      agentChatProviderGate: new LatestRequest(signal),
      globalLogic: this.deps.globalLogic,
      bgModules: this.deps.bgModules,
      getState: () => this.state,
      setState: (patch) => this.setState(patch),
      getInputs: () => this.currentInputs,
      setMode: this.setMode,
      openTagPicker: this.openTagPicker,
      setDisplayMode: this.setDisplayMode,
      savePage: this.savePage,
      revealShortcutSaveRibbon: this.revealShortcutSaveRibbon,
      openDashboard: this.openDashboard,
      openAskAI: this.openAskAI,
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
