import type { PhoneShellHostAdapter } from "@/features/in-page-ui/ui/phone-shell/types";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import type { MobileActionSidebarBridgeServiceInterface } from "@/features/mobile-browser/types";
import type { SidebarLogicState } from "./logic-state";
import type { SidebarDisplayMode } from "../../utils/sidebar-mode";

export interface SidebarViewState {
  isMoreMenuOpen: boolean;
  isSidebarMenuOpen: boolean;
  menuTriggerViewportY: number | null;
  isToolsSheetOpen: boolean;
  hasMountedSidebarMenuOverlay: boolean;
  hasDismissedActivationIntro: boolean;
  dismissedUpdateVersion: string | null;
  optimisticSidebarMode: SidebarDisplayMode | null;
  suppressSaveDeleteHover: boolean;
  isAutoHighlightColorPickerOpen: boolean;
  hasMountedDashboard: boolean;
  currentPostHasVideo: boolean;
  /** The open state the sidebar animates from; it catches up once the animation ends. */
  previousSidebarOpen: boolean | null;
  ribbonAddTagsElement: HTMLButtonElement | null;
  sidebarMenuButtonElement: HTMLButtonElement | null;
}

export interface SidebarViewInputs {
  defaultSidebarMode?: SidebarDisplayMode;
  configuredSidebarMode?: SidebarDisplayMode;
  showContentLoadingState?: boolean;
  /** The page and the person's onboarding ask for the activation intro. */
  canShowActivationIntro: boolean;
  /** The settings hide the sidebar trigger on this page. */
  isTriggerBlockedBySettings: boolean;
  useMobileActionBarLayout: boolean;
  shouldUseSideBySideMobileBrowserLayout: boolean;
  events: ExtUIContextType["events"];
  /** The phone frame host's adapter while the frame is used; its `openNotes` replaces the Notes route. */
  phoneShellAdapter?: Pick<PhoneShellHostAdapter, "openNotes" | "openSummary">;
}

/** The sidebar state that the view follows. */
export type SidebarViewSource = Pick<
  SidebarLogicState,
  | "mode"
  | "hasSidebarBeenOpened"
  | "isActionRibbonDragging"
  | "isDashboardRuntimePreloaded"
  | "isTagPickerOpen"
  | "setForceOpen"
  | "visitedTabs"
>;

/** What the view asks the sidebar to do. */
export interface SidebarViewActions {
  setMode: (
    mode: SidebarLogicState["mode"],
    options?: { force?: boolean },
  ) => Promise<void>;
  scheduleRibbonClose: () => void;
  cancelRibbonClose: () => void;
  openTagPicker: () => Promise<void>;
  closeTagPicker: () => void;
  openAutoTaggingManager: () => void;
  openAskAI: (options: { shiftKey: boolean }) => void;
  openDashboard: () => Promise<void>;
  setAskAiDisplay: (display: "floating" | "sidebar") => Promise<void>;
  setDisplayMode: (mode: SidebarDisplayMode) => Promise<void>;
  setDefaultHighlightColor: (colorId: number) => Promise<void>;
  savePage: () => Promise<boolean>;
  stageCurrentPageDelete: () => boolean;
  showDeletePageConfirmation: () => boolean;
  showCurrentWindowTabImportOverlay: () => void;
}

export interface SidebarViewDependencies {
  /** The first inputs and state: the getters work only after the sidebar is constructed. */
  initial: { inputs: SidebarViewInputs; sidebarState: SidebarViewSource };
  getInputs: () => SidebarViewInputs;
  getSidebarState: () => SidebarViewSource;
  subscribeToSidebar: (listener: () => void) => () => void;
  getActions: () => SidebarViewActions;
  mobileActionSidebarBridge: MobileActionSidebarBridgeServiceInterface;
}
