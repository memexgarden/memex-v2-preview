import type {
  AriaRole,
  HTMLAttributeAnchorTarget,
  MouseEvent,
  ReactNode,
} from "react";
import type { DashboardDisplayContext } from "../../utils/action-bar-layout";
import { DashboardRoute } from "../../utils/event-router";
import { ReaderSidebarContent } from "@/features/reader-sidebar/types";
import { IconSource } from "@/features/icons/types";

export type ListMenuItem = {
  id?: string;
  label: ReactNode;
  content?: ReactNode;
  icon?: IconSource;
  iconComponent?: ReactNode;
  iconOriginalImage?: boolean;
  ariaLabel?: string;
  title?: string;
  disabled?: boolean;
  selected?: boolean;
  testId?: string;
  tooltipContent?: ReactNode;
  tooltipPlacement?: import("@/features/core/ui/components/overlay").Placement;
  endAdornment?: ReactNode;
  role?: AriaRole;
  href?: string;
  target?: HTMLAttributeAnchorTarget;
  rel?: string;
  onClick: (event: MouseEvent<HTMLElement>) => void;
};

export type DashboardActionMode = "search" | "ask";
export type DashboardActionModeSelectionOptions = {
  openInSideColumn: boolean;
  shiftKey?: boolean;
  syncUrl?: boolean;
};
export type DashboardSidebarShellState = {
  canToggleSideBySide: boolean;
  canCloseSidebar?: boolean;
  displayMode: "overlay" | "sidepanel";
  canShowTranscript?: boolean;
  transcriptContent?: ReaderSidebarContent;
  showBlockPageAction?: boolean;
  showSavePageAction?: boolean;
  headerActions?: ReactNode;
};

export interface DashboardActionBarProps {
  activeMode: DashboardActionMode;
  activeModes?: DashboardActionMode[];
  activeRoute?: DashboardRoute;
  legalPageQuery: string;
  onOpenSettings: () => void;
  onOpenFileDropOverlay: () => void;
  onCreateView: () => void;
  onLogout: () => void;
  onCloseActiveSidebarRoute?: () => void;
  onCloseMode: (mode: DashboardActionMode) => void;
  onSelectMode: (
    mode: DashboardActionMode,
    options: DashboardActionModeSelectionOptions,
  ) => void;
  canOpenSideColumn?: boolean;
  isMobile?: boolean;
  shouldUseMobileSafeArea?: boolean;
  hasInstalledExtension?: boolean;
  context?: DashboardDisplayContext;
  showAskAction?: boolean;
  showAddContentAction?: boolean;
  searchFilterSidebar?: {
    isOpen: boolean;
    onToggleOpen: () => void;
  };
  sidebarShellState?: DashboardSidebarShellState;
}
