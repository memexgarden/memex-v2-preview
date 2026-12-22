import { Logic } from "@app/common/features/core/logic/logic";
import type { NotesListSourceContext } from "./types";
import type { AnnotationEntity } from "@app/common/features/page-interactions/types";
import type {
  NotesRenderModelKeys,
  NotesRenderModelRevealParams,
} from "./ui/notes-list-render-model-reveal";

type NotesListSyncInputs = {
  isAnnotationRepliesMode: boolean;
  onSourceContextChange?: (sourceContext?: NotesListSourceContext) => void;
  selectedSharedResourceId?: string;
  selectedSharedSource?: unknown;
  notesRenderModelKey: string;
  notesRenderKey: string;
  isNotesRenderModelReady: boolean;
  notesLoadState: string | undefined;
  selectedNotesSourceLoadIntentKey: string;
  notes: AnnotationEntity[];
  noteAuthorHydrationKey: string;
  /** The view of the notes list. */
  view: {
    shouldNotifySourceContext: (sourceContextKey: string) => boolean;
    /** Returns the cancel of a reveal that waits for the next frame. */
    syncNotesRenderModel: (params: NotesRenderModelKeys) => () => void;
    markNotesRenderModelRevealed: (
      params: NotesRenderModelRevealParams,
    ) => void;
  };
  getSharedNoteSourceContext: (
    sharedResourceId: string,
  ) => NotesListSourceContext;
  loadCollaborativeAuthorProfiles: (notes: AnnotationEntity[]) => Promise<void>;
};

interface NotesListSyncDeps {
  initialInputs: NotesListSyncInputs;
  /** Recreate the sync when the view or the notes are replaced. */
  viewOwner: object;
  notesOwner: object;
}

/**
 * Follows the notes the list renders: tells the parent about the selected
 * source, reveals the notes once they rendered, and loads note author profiles.
 */
export class NotesListSyncLogic extends Logic<
  NotesListSyncDeps,
  Record<never, never>
> {
  private cancelNotesRenderModelSync: () => void = () => undefined;

  constructor(deps: NotesListSyncDeps) {
    super({ deps, initialState: {} });
  }

  protected async onInitialize(): Promise<void> {
    this.notifySourceContext();
    this.syncNotesRenderModel();
    this.markNotesRenderModelRevealed();
    void this.currentInputs.loadCollaborativeAuthorProfiles(
      this.currentInputs.notes,
    );
  }

  protected onInputsChange(previous: NotesListSyncInputs): void {
    const inputs = this.currentInputs;
    if (
      previous.isAnnotationRepliesMode !== inputs.isAnnotationRepliesMode ||
      previous.onSourceContextChange !== inputs.onSourceContextChange ||
      previous.selectedSharedResourceId !== inputs.selectedSharedResourceId ||
      previous.selectedSharedSource !== inputs.selectedSharedSource
    ) {
      this.notifySourceContext();
    }
    if (previous.notesRenderModelKey !== inputs.notesRenderModelKey) {
      this.syncNotesRenderModel();
    }
    if (
      previous.isNotesRenderModelReady !== inputs.isNotesRenderModelReady ||
      previous.notesRenderModelKey !== inputs.notesRenderModelKey ||
      previous.notesLoadState !== inputs.notesLoadState ||
      previous.selectedNotesSourceLoadIntentKey !==
        inputs.selectedNotesSourceLoadIntentKey
    ) {
      this.markNotesRenderModelRevealed();
    }
    if (previous.noteAuthorHydrationKey !== inputs.noteAuthorHydrationKey) {
      void this.currentInputs.loadCollaborativeAuthorProfiles(inputs.notes);
    }
  }

  protected async onCleanup(): Promise<void> {
    this.cancelNotesRenderModelSync();
  }

  private notifySourceContext(): void {
    const {
      isAnnotationRepliesMode,
      onSourceContextChange,
      selectedSharedResourceId,
    } = this.currentInputs;
    if (isAnnotationRepliesMode || onSourceContextChange == null) {
      return;
    }
    const sourceContext =
      selectedSharedResourceId != null
        ? this.currentInputs.getSharedNoteSourceContext(
            selectedSharedResourceId,
          )
        : undefined;
    const nextSourceContextKey =
      sourceContext == null
        ? "my"
        : `shared:${sourceContext.sharedResourceId}:${(
            sourceContext.authorUserIds ?? []
          ).join(":")}`;
    if (
      !this.currentInputs.view.shouldNotifySourceContext(nextSourceContextKey)
    ) {
      return;
    }
    onSourceContextChange(sourceContext);
  }

  private syncNotesRenderModel(): void {
    this.cancelNotesRenderModelSync();
    this.cancelNotesRenderModelSync =
      this.currentInputs.view.syncNotesRenderModel({
        notesRenderModelKey: this.currentInputs.notesRenderModelKey,
        notesRenderKey: this.currentInputs.notesRenderKey,
      });
  }

  private markNotesRenderModelRevealed(): void {
    const {
      isNotesRenderModelReady,
      notesRenderModelKey,
      notesLoadState,
      selectedNotesSourceLoadIntentKey,
    } = this.currentInputs;
    if (
      !isNotesRenderModelReady ||
      (notesLoadState !== "success" && notesLoadState !== "error")
    ) {
      return;
    }
    this.currentInputs.view.markNotesRenderModelRevealed({
      isNotesRenderModelReady,
      notesRenderModelKey,
      notesLoadState,
      selectedNotesSourceLoadIntentKey,
    });
  }
}
