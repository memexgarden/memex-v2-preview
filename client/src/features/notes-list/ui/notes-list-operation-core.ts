import type { TaskName } from "@app/common/features/core/logic/logic";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { SharedNoteSourceListItem } from "@app/common/features/sharing/types";
import type {
  NotesListDependencies,
  NotesListProps,
  NotesListState,
} from "../logic-types";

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
  executeTask: (
    name: TaskName<NotesListState>,
    task: () => Promise<void>,
  ) => Promise<void>;
  resolveContentEntity: (id: string) => ContentEntity | null;
  getSelectedSharedResourceId: () => string | undefined;
  getSelectedSharedNoteSource: () => SharedNoteSourceListItem | undefined;
  getWritableSelectedSharedResourceId: () => string | undefined;
  getSelectedReferenceCacheKey: () => string;
  setEditMode: (id: string, mode: "edit" | "view") => void;
}
