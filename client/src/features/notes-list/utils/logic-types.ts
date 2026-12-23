import type { TaskState } from "@app/common/features/core/logic/logic";
import type { AnnotationEntity } from "@app/common/features/page-interactions/types";
import type { SharedNoteSourceListItem } from "@app/common/features/sharing/types";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import type {
  NotesSourceSelection,
  NotesListSourceContext,
  AnnotationRelatedAnnotationsFilter,
} from "../types";

export type NotesAccess = Pick<
  NotesListProps,
  | "contentEntityId"
  | "currentUserId"
  | "hasAuthSession"
  | "cachedPublicToken"
  | "sourceContext"
>;

export interface NotesListState {
  loadedAccess: NotesAccess | null;
  lastFocusedId: string | null;
  shouldResetNewNoteEditor: boolean;
  editModes: Record<AnnotationEntity["id"], "edit" | "view">;
  editingEnabled: Record<AnnotationEntity["id"], boolean>;
  isSearchOpen: Record<string, boolean>;
  isTagPickerOpen: Record<string, boolean>;
  isSourceDropdownOpen: boolean;
  isExportDropdownOpen: boolean;
  isExportCopied: boolean;
  selectedSource: NotesSourceSelection;
  annotationRelatedAnnotationsFilter: AnnotationRelatedAnnotationsFilter;
  sharedNoteSources: SharedNoteSourceListItem[];
  sharedNoteSourcesByContentEntityId: Record<
    string,
    SharedNoteSourceListItem[]
  >;
  sharedNoteSourcesContentEntityId: string | null;
  sharedNoteSourcesLoadState: TaskState;
  sharedNoteSourcesLoadError: string | null;
  selectedSharedSourceNotesLoadState: TaskState;
  selectedSharedSourceNotesLoadError: string | null;
  unsavedNotesRetryState: TaskState;
  unsavedNotesRetryError: string | null;
  notesLoadState: TaskState;
  notesLoadError: string | null;
  restoreUnsavedNotesState: TaskState;
  restoreUnsavedNotesError: string | null;
  exportNotesState: TaskState;
  exportNotesError: string | null;
  succeededUnsavedNoteRetryIds: Record<AnnotationEntity["id"], true>;
}

export interface NotesListProps extends Omit<
  ExtUIContextType,
  "services" | "globalLogic" | "bgModules" | "storage" | "globalState"
> {
  contentEntityId: string;
  sourceContext?: NotesListSourceContext;
  forceLoadRequestKey?: number;
  currentUserId?: string;
  hasAuthSession?: boolean | null;
  cachedPublicToken?: string;
}

export type NotesListDependencies = Pick<
  ExtUIContextType,
  "services" | "globalLogic" | "bgModules" | "storage"
>;
