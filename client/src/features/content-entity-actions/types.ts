import type { ReactNode } from "@/features/core/logic/react-types";
import type { DashboardViewType } from "@/features/dashboard/types";
import type {
  NotesListSourceContext,
  NotesSidebarSection,
} from "@/features/notes-list/types";

export interface ContentEntityOverlayFrameProps {
  isMobile: boolean;
  isOpen: boolean;
  title: string;
  mobilePlacement?: "viewport" | "container";
  mobileCloseButtonPlacement?: "leftBack" | "rightClose";
  mobileTitle?: ReactNode;
  mobileRightAction?: ReactNode;
  mobileBackAriaLabel?: string;
  mobileBottomInset?: string;
  includeBottomSafeArea?: boolean;
  hideDesktopHeader?: boolean;
  desktopLayout?: "side-panel" | "centered";
  contentOwnsScroll?: boolean;
  ariaLabel: string;
  zIndex?: number;
  onClose: () => void;
  shouldClose?: () => boolean;
  children: ReactNode;
}
export interface ContentEntityNotesOverlayProps {
  isMobile: boolean;
  isOpen: boolean;
  contentEntityId: string;
  title?: string;
  mobilePlacement?: ContentEntityOverlayFrameProps["mobilePlacement"];
  mobileCloseButtonPlacement?: ContentEntityOverlayFrameProps["mobileCloseButtonPlacement"];
  initialEditNoteId?: string;
  initialSidebarSection?: NotesSidebarSection;
  forceLoadRequestKey?: number;
  mobileBottomInset?: string;
  includeBottomSafeArea?: boolean;
  dashboardViewType?: DashboardViewType;
  canNavigateBack?: boolean;
  onNavigateBack?: () => void;
  sourceContext?: NotesListSourceContext;
  onSourceContextChange?: (sourceContext?: NotesListSourceContext) => void;
  onOpenNestedNotes?: (
    contentEntityId: string,
    sourceContext?: NotesListSourceContext,
  ) => void;
  onClose: () => void;
  shouldClose?: () => boolean;
}
export interface ContentEntityTagPickerOverlayProps {
  contentId: string;
  isOpen?: boolean;
  title?: string;
  fullscreen?: boolean;
  renderAsBottomSheet?: boolean;
  portalContainer?: "shadow-root" | "document-body";
  bottomSheetPortalContainer?: Element | DocumentFragment | null;
  mobileBottomInset?: string;
  includeBottomSafeArea?: boolean;
  onClose: () => void;
}
