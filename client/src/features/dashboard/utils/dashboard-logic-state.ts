import type { TaskState } from "@app/common/features/core/logic/logic";
import type {
  NotesListSourceContext,
  NotesSidebarSection,
} from "@/features/notes-list/types";
import type { DashboardRoute } from "@/features/core/live/ui/types";
import {
  type ColumnType,
  type DashboardInitialActiveSidebarState,
  type DashboardSidebarMode,
  getDefaultDashboardActiveSidebarState,
} from "./dashboard-persisted-layout";

export interface DashboardState {
  logoutState: TaskState;
  logoutError: string | null;
  columnOrder: ColumnType[];
  showNotes: boolean;
  showSettings: boolean;
  selectedContentId?: string;
  notesContentStack: string[];
  notesSourceContextByContentEntityId: Record<string, NotesListSourceContext>;
  notesForceLoadRequestKeyByContentEntityId: Record<string, number>;
  initialEditNoteId?: string;
  initialNotesSidebarSection?: NotesSidebarSection;
  draggedType: ColumnType | null;
  aiChatWidth: number;
  showAIChat: boolean;
  activeSidebarIsOpen: boolean;
  activeSidebarMode: DashboardSidebarMode;
  activeSidebarWidth: number;
  activeSidebarPointerHasEnteredOverlay: boolean;
  activeSidebarShouldAnimate: boolean;
  isFileDragActive: boolean;
  pendingImageUploads: number;
  activeRoute: DashboardRoute;
}

/** The state of a new dashboard for its first inputs. */
export function getInitialDashboardState(inputs: {
  initialActiveSidebarState?: DashboardInitialActiveSidebarState;
  initialDashboardSideColumnWidth?: number;
  initialRoute?: DashboardRoute;
}): DashboardState {
  const activeSidebarState =
    inputs.initialActiveSidebarState ?? getDefaultDashboardActiveSidebarState();
  return {
    logoutState: "pristine",
    logoutError: null,
    columnOrder: ["search", "agent-chat"],
    showNotes: inputs.initialRoute === "notes",
    showSettings: inputs.initialRoute === "settings",
    draggedType: null,
    notesContentStack: [],
    notesSourceContextByContentEntityId: {},
    notesForceLoadRequestKeyByContentEntityId: {},
    initialEditNoteId: undefined,
    initialNotesSidebarSection: undefined,
    aiChatWidth: inputs.initialDashboardSideColumnWidth ?? 500,
    showAIChat: inputs.initialRoute === "agent-chat",
    ...activeSidebarState,
    isFileDragActive: false,
    pendingImageUploads: 0,
    activeRoute: inputs.initialRoute ?? "search",
  };
}
