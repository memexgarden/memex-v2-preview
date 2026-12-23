import type { Effect } from "effect";
import type { TaskName } from "@app/common/features/core/logic/logic";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { SharedNoteSourceListItem } from "@app/common/features/sharing/types";
import type { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import type { TaskQueue } from "@/features/core/utils/tasks";
import type { NotesSourceSelection } from "../types";
import type {
  NotesListDependencies,
  NotesListProps,
  NotesListState,
} from "../utils/logic-types";

/** The latest requests of the notes list; a new one cancels the last one. */
export interface NotesListRequests {
  notes: LatestRequest;
  sharedSources: LatestRequest;
  selectedSource: LatestRequest;
  reload: LatestRequest;
}

/** The last source that the reader picked, and the page that was open then. */
export interface ReaderSourceChoice {
  contentEntityId: string;
  source: NotesSourceSelection;
}

/**
 * The parts of NotesListLogic that its operation functions use. The Logic
 * owns the state; each function takes only the members that it needs.
 */
export interface NotesListOperationCore {
  deps: NotesListDependencies;
  getSignal: () => AbortSignal;
  getState: () => NotesListState;
  setState: (state: Partial<NotesListState>) => void;
  getInputs: () => NotesListProps;
  executeTask: <E>(
    name: TaskName<NotesListState>,
    task: () => Promise<void> | Effect.Effect<void, E>,
  ) => Promise<void>;
  resolveContentEntity: (id: string) => ContentEntity | null;
  getSelectedSharedResourceId: () => string | undefined;
  getSelectedSharedNoteSource: () => SharedNoteSourceListItem | undefined;
  getWritableSelectedSharedResourceId: () => string | undefined;
  getSelectedReferenceCacheKey: () => string;
  setEditMode: (id: string, mode: "edit" | "view") => void;
  getResolvedContentEntityId: () => string;
  isCurrentContentEntityAnnotation: () => boolean;
  getPublicTokenForNotesLoad: () => string | null | undefined;
  hasCachedSelectedSharedNotes: (sharedResourceId: string) => boolean;
  /** Selects a source as the reader does, and loads its notes. */
  selectSource: (source: NotesSourceSelection) => Promise<void>;
  requests: NotesListRequests;
  sharedSourceSelection: {
    /** The public token whose newest shared source was selected. */
    initializedPublicToken: string | null;
    readerChoice: ReaderSourceChoice | null;
  };
  /** The author sets whose profiles are loaded or loading. */
  requestedAuthorProfileKeys: Set<string>;
  /** Runs one notes export after the other. */
  exportQueue: TaskQueue;
  /** The timer that hides the copy feedback of the notes export. */
  exportFeedback: { timeout: ReturnType<typeof setTimeout> | null };
}
