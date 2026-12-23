import type { TaskState } from "@app/common/features/core/logic/logic";
import type {
  BaseGlobalUILogicType,
  ExtUIContextType,
  ExtUIEvent,
} from "@/features/core/live/ui/types";
import type { ActionRibbonItemId } from "@app/common/features/users/types";
import type { Mode } from "./sidebar-logic";
import type { Tab } from "../../types";
import type { SidebarViewInputs } from "./view-logic-types";

interface ImageSaveRemoteInterface {
  contextMenu: {
    saveImage(params: { imageUrl: string }): Promise<void>;
  };
}

export function hasImageSaveRemoteInterface(
  remoteInterface: unknown,
): remoteInterface is ImageSaveRemoteInterface {
  if (remoteInterface == null || typeof remoteInterface !== "object") {
    return false;
  }

  const contextMenu = (remoteInterface as { contextMenu?: unknown })
    .contextMenu;
  if (contextMenu == null || typeof contextMenu !== "object") {
    return false;
  }

  return (
    typeof (contextMenu as { saveImage?: unknown }).saveImage === "function"
  );
}

interface SidebarTaskState {
  enableAutoModeState: TaskState;
  enableAutoModeError: string | null;
  openDashboardState: TaskState;
  openDashboardError: string | null;
  savePageState: TaskState;
  savePageError: string | null;
  confirmPageDeleteState: TaskState;
  confirmPageDeleteError: string | null;
  toggleThemeState: TaskState;
  toggleThemeError: string | null;
  openTagPickerState: TaskState;
  openTagPickerError: string | null;
  saveDraggedImageState: TaskState;
  saveDraggedImageError: string | null;
  setAskAiDisplayState: TaskState;
  setAskAiDisplayError: string | null;
}

/** No sidebar task has run yet. */
function createSidebarTaskInitialState(): SidebarTaskState {
  return {
    enableAutoModeState: "pristine",
    enableAutoModeError: null,
    openDashboardState: "pristine",
    openDashboardError: null,
    savePageState: "pristine",
    savePageError: null,
    confirmPageDeleteState: "pristine",
    confirmPageDeleteError: null,
    toggleThemeState: "pristine",
    toggleThemeError: null,
    openTagPickerState: "pristine",
    openTagPickerError: null,
    saveDraggedImageState: "pristine",
    saveDraggedImageError: null,
    setAskAiDisplayState: "pristine",
    setAskAiDisplayError: null,
  };
}

export interface SidebarLogicState extends SidebarTaskState {
  mode: Mode;
  hasSidebarBeenOpened: boolean;
  isDashboardRuntimePreloaded: boolean;
  displayMode: "overlay" | "sidepanel";
  /** The open sidebar shows as a movable panel over the page. */
  isFloating: boolean;
  canFloat: boolean;
  tab: Tab;
  visitedTabs: Set<Tab>;
  width?: number;
  isTagPickerOpen: boolean;
  isAutoTaggingManagerOpen: boolean;
  queryMode: "search" | "ask";
  setForceOpen?: boolean;
  isResizing: boolean;
  isHelpIframeOpen: boolean;
  tagPickerTargetElement?: HTMLElement;
  draggedImageUrl?: string;
  isDraggedImageOverDropZone: boolean;
  isAutoHighlightActive: boolean;
  actionRibbonOrder?: ActionRibbonItemId[];
  isActionRibbonDragging: boolean;
  initialDashboardEventBatch?: {
    id: number;
    events: ExtUIEvent[];
  };
}

export const isMobileActionSidebarRuntime = (
  deps: Omit<SidebarLogicDependencies, "globalState">,
): boolean => {
  const deviceInfo = deps.globalLogic.state.deviceInfo;

  if (
    deps.renderMode === "mobile-browser" &&
    deps.forceDesktopSidebarLayout === true
  ) {
    return true;
  }

  if (deviceInfo?.isMobileAppWebView === true) {
    return deviceInfo.presentation === "touch";
  }

  return (
    deps.globalLogic.state.isMobile === true ||
    deviceInfo?.isMobilePreview === true ||
    deps.renderMode === "mobile-browser"
  );
};

/** Only the extension's sidebar on a desktop page can float; the reader, Obsidian and phones keep it docked. */
export const canSidebarFloat = (
  deps: Omit<SidebarLogicDependencies, "globalState">,
): boolean =>
  !deps.services.runtimeConfig.isWebApp &&
  deps.hostEnvironment == null &&
  deps.onHostLayoutUpdate == null &&
  !isMobileActionSidebarRuntime(deps);

type SidebarHostLayoutUpdate = {
  displayMode: "overlay" | "sidepanel";
  width?: number;
  sidebarMode: Mode;
};

export interface SidebarLogicDependencies extends ExtUIContextType<BaseGlobalUILogicType> {
  ribbonCloseDelayMs?: number;
  shortcutSaveRibbonVisibleMs?: number;
  sayHelloFakeTimeout?: number;
  sendMessageButtonResetTimeout?: number;
  hostEnvironment?: "web" | "obsidian" | "obsidian-embed";
  defaultTab?: Tab;
  defaultQueryMode?: "search" | "ask";
  defaultSidebarMode?: "sideBySide" | "overlay";
  renderMode?: string;
  forceDesktopSidebarLayout?: boolean;
  initialMobileActionSidebarVisible?: boolean;
  forceInitialSidebarOpen?: boolean;
  onInitialized?: () => void;
  hideMobileActionSidebarOnClose?: boolean;
  onResizeStart?: () => void;
  onResizeEnd?: (width?: number) => void;
  onHostLayoutUpdate?: (update: SidebarHostLayoutUpdate) => void;
  /** The width to open at instead of the saved sidebar width, until the person resizes it. */
  initialWidth?: number;
  /** The widest the person can drag the sidebar; 1200 px when not given. */
  maxWidth?: number;
  suppressLoadStateReinitialize?: boolean;
  onMobileActionSidebarHiddenChange?: (isHidden: boolean) => void;
}

export type SidebarLogicInputs = Omit<
  SidebarLogicDependencies,
  "services" | "globalLogic" | "bgModules" | "storage" | "globalState"
> &
  SidebarViewInputs & {
    /** The global page load state, subscribed by the component: a page reload disconnects the sidebar. */
    loadState: TaskState;
  };

export type SidebarLogicDeps = Pick<
  SidebarLogicDependencies,
  "services" | "globalLogic" | "bgModules" | "storage"
> & {
  initialInputs: SidebarLogicInputs;
};

export function createSidebarInitialState(
  dependencies: Omit<SidebarLogicDependencies, "globalState">,
): Omit<SidebarLogicState, keyof SidebarTaskState> {
  const isMobile = dependencies.globalLogic.state.isMobile;
  const { isWebApp } = dependencies.services.runtimeConfig;
  const isObsidianEmbedHost = dependencies.hostEnvironment === "obsidian-embed";
  const isObsidianHost =
    dependencies.hostEnvironment === "obsidian" || isObsidianEmbedHost;
  const shouldStartMobileBrowserHidden =
    dependencies.renderMode === "mobile-browser" &&
    isMobileActionSidebarRuntime(dependencies) &&
    dependencies.initialMobileActionSidebarVisible === false;
  const shouldForceInitialSidebarOpen =
    dependencies.forceInitialSidebarOpen === true;
  const mode: Mode = shouldForceInitialSidebarOpen
    ? "sidebar"
    : shouldStartMobileBrowserHidden
      ? "hidden"
      : isObsidianHost
        ? "sidebar"
        : isWebApp
          ? "default"
          : isMobile
            ? "ribbon"
            : "default";
  const defaultTab = dependencies.defaultTab;
  const tab: Tab =
    defaultTab === "ask-search"
      ? dependencies.defaultQueryMode === "ask"
        ? "agent-chat"
        : "search"
      : (defaultTab ??
        (isObsidianEmbedHost
          ? "notes"
          : isObsidianHost
            ? "search"
            : isWebApp
              ? "search"
              : "notes"));
  const queryMode = tab === "agent-chat" ? "ask" : "search";

  const configuredSidebarMode = (
    dependencies.globalLogic.plugins.settings.state.settings?.inpageUi?.find(
      (item) => item.id === "sidebarMode",
    )?.localConfig as { mode?: "sideBySide" | "overlay" } | undefined
  )?.mode;
  const initialSidebarMode = dependencies.onHostLayoutUpdate
    ? dependencies.defaultSidebarMode
    : (configuredSidebarMode ?? dependencies.defaultSidebarMode ?? "overlay");

  return {
    mode,
    hasSidebarBeenOpened:
      isWebApp || isObsidianHost || shouldForceInitialSidebarOpen,
    isDashboardRuntimePreloaded: false,
    displayMode: initialSidebarMode === "sideBySide" ? "sidepanel" : "overlay",
    isFloating: false,
    canFloat: canSidebarFloat(dependencies),
    tab,
    visitedTabs:
      isWebApp || isObsidianHost || shouldForceInitialSidebarOpen
        ? new Set([tab])
        : new Set(),
    width: undefined,
    isTagPickerOpen: false,
    isAutoTaggingManagerOpen: false,
    queryMode,
    isResizing: false,
    isHelpIframeOpen: false,
    tagPickerTargetElement: undefined,
    draggedImageUrl: undefined,
    isDraggedImageOverDropZone: false,
    isAutoHighlightActive: false,
    ...(shouldForceInitialSidebarOpen ? { setForceOpen: true } : {}),
    actionRibbonOrder: undefined,
    isActionRibbonDragging: false,
  };
}

/** The state of a sidebar that has not started and ran no task. */
export function createSidebarLogicState(
  deps: SidebarLogicDeps,
): SidebarLogicState {
  return {
    ...createSidebarInitialState({ ...deps, ...deps.initialInputs }),
    ...createSidebarTaskInitialState(),
  };
}
