import { Effect } from "effect";
import type {
  AnnotationEntity,
  ContentEntity,
} from "@app/common/features/page-interactions/types";
import { trackAccount } from "@/features/core/utils/track-account";
import { AccountChangedError } from "@/features/core/utils/require-current-account";
import type { ConfirmationDialogPlugin } from "@/features/core/ui/components/confirmation-dialog/confirmation-dialog-plugin";
import { DEFAULT_NOTES_EDITOR_ID } from "../types";
import type { NotesListOperationCore } from "./notes-list-operation-core";

function getWritableSelectedSharedReferenceCacheKey(
  core: Pick<
    NotesListOperationCore,
    "getWritableSelectedSharedResourceId" | "getSelectedReferenceCacheKey"
  >,
): string | undefined {
  return core.getWritableSelectedSharedResourceId() != null
    ? core.getSelectedReferenceCacheKey()
    : undefined;
}

function isSamePage(saved: ContentEntity, current: ContentEntity | null) {
  return (
    current != null &&
    (current.id === saved.id ||
      (saved.external_id != null && current.external_id === saved.external_id))
  );
}

const submit = <A>(write: () => Promise<A>) =>
  Effect.tryPromise({ try: write, catch: (error) => error });

/**
 * Saves the content of the active editor as a new or edited note: as a
 * reply of an annotation, into the writable shared source, or as the
 * user's own note. Returns the note id, or nothing when no note is saved.
 * Rule W: the save and its failure report finish also after the list closes.
 */
export function saveNotesListNote(
  core: Pick<
    NotesListOperationCore,
    | "deps"
    | "getSignal"
    | "setState"
    | "getInputs"
    | "resolveContentEntity"
    | "getSelectedSharedResourceId"
    | "getSelectedSharedNoteSource"
    | "getWritableSelectedSharedResourceId"
    | "getSelectedReferenceCacheKey"
    | "setEditMode"
    | "sharedSourceSelection"
    | "selectSource"
  >,
  props: {
    id?: string;
    onNewNoteId?: (noteId: AnnotationEntity["id"]) => void;
    saveAsPrivate?: boolean;
  },
): Effect.Effect<AnnotationEntity["id"] | undefined, unknown> {
  const submittedContentId = core.getInputs().contentEntityId;
  const choiceAtSubmit = core.sharedSourceSelection.readerChoice;
  const contentEntity = core.resolveContentEntity(submittedContentId);
  if (!contentEntity) {
    return Effect.fail(new Error("No content data found"));
  }

  return Effect.gen(function* () {
    const signal = core.getSignal();

    const exists =
      (contentEntity as ContentEntity & { unsaved?: boolean }).unsaved ===
      false;

    if (contentEntity.type === "web" && !exists) {
      const isAllowed = core.deps.globalLogic.isActionAllowed({
        showPricingModal: true,
      });
      if (!isAllowed) {
        return;
      }
    }
    const selectedSharedResourceIdForSave =
      contentEntity.type === "annotation"
        ? undefined
        : core.getSelectedSharedResourceId();
    const selectedSharedSourceForSave =
      selectedSharedResourceIdForSave != null
        ? core.getSelectedSharedNoteSource()
        : undefined;
    const shouldSaveLocallyFromReadOnlySharedSource =
      selectedSharedResourceIdForSave != null &&
      selectedSharedSourceForSave?.currentUserRole === "viewer";
    if (shouldSaveLocallyFromReadOnlySharedSource) {
      core.setState({
        selectedSource: { type: "my" },
        selectedSharedSourceNotesLoadState: "pristine",
      });
    }
    const sharedResourceIdForSave =
      shouldSaveLocallyFromReadOnlySharedSource ||
      contentEntity.type === "annotation"
        ? undefined
        : core.getWritableSelectedSharedResourceId();
    const sharedReferenceCacheKeyForSave =
      contentEntity.type === "annotation"
        ? undefined
        : getWritableSelectedSharedReferenceCacheKey(core);
    const referenceCacheKeyForSave =
      contentEntity.type === "annotation"
        ? contentEntity.id
        : sharedReferenceCacheKeyForSave != null
          ? sharedReferenceCacheKeyForSave
          : undefined;
    // The list can close while the new note waits for its id.
    const { globalLogic, bgModules } = core.deps;
    const { events } = core.getInputs();
    const activeEditor = globalLogic.getActiveEditor();
    const userId = globalLogic.state.user?.id;
    let content = activeEditor?.getEditorJSONState();
    let isEmpty = activeEditor?.isEmpty();
    let existingId: string | undefined;
    let noteId = props.id;
    if (props.id) {
      core.setEditMode(props.id, "view");
      existingId = core.deps.globalLogic.state.contentEntities?.[props.id]?.id;
    } else {
      noteId = yield* submit(() =>
        core.deps.globalLogic.generateContentId("annotation"),
      );
      if (globalLogic.state.user?.id !== userId) {
        // The text stays in the editor. It must not go to the next account.
        const error = new AccountChangedError();
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: report an account change during submitted note ID generation even after the list closes.
        bgModules.errorHandling.events.emitDetached({
          type: "captureError",
          error,
          options: { context: "notes-list:save-note", errorClass: "yellow" },
        });
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: surface the account-change save error even after the list closes.
        events.emitDetached({
          type: "showError",
          errorCategory: "red",
          message: "Error saving note: " + error.message,
        });
        return;
      }
      props.onNewNoteId?.(noteId);
    }
    const isEditorOpen =
      activeEditor != null &&
      // oxlint-disable-next-line architecture/logic-signal -- Rule W: check whether the editor is still open before committing the submitted note save.
      globalLogic.getEditor(activeEditor.getEditorId()) === activeEditor;
    if (isEditorOpen) {
      // The reader can add text during the wait.
      content = activeEditor.getEditorJSONState();
      isEmpty = activeEditor.isEmpty();
    }
    if (isEmpty) {
      return;
    }
    if (!content) {
      return;
    }

    if (
      isEditorOpen &&
      activeEditor.getEditorId() === DEFAULT_NOTES_EDITOR_ID
    ) {
      activeEditor.clearContent();
    }

    const isAnnotationReply = contentEntity.type === "annotation";

    if (isAnnotationReply) {
      yield* submit(() =>
        core.deps.globalLogic.saveNoteToPage(
          content,
          contentEntity.id,
          noteId,
          !!existingId,
          {
            referenceCacheKey: referenceCacheKeyForSave,
            skipAutoSourceReference: true,
            ...(props.saveAsPrivate === true ? { private: true } : {}),
          },
        ),
      );
    } else if (
      sharedResourceIdForSave != null ||
      referenceCacheKeyForSave != null
    ) {
      yield* submit(() =>
        core.deps.globalLogic.saveNoteToPage(
          content,
          contentEntity.id,
          noteId,
          !!existingId,
          {
            sharedResourceId: sharedResourceIdForSave,
            referenceCacheKey: referenceCacheKeyForSave,
            ...(props.saveAsPrivate === true ? { private: true } : {}),
          },
        ),
      );
    } else {
      yield* submit(() =>
        core.deps.globalLogic.saveNoteToPage(
          content,
          contentEntity.id,
          noteId,
          !!existingId,
          props.saveAsPrivate === true ? { private: true } : undefined,
        ),
      );
    }
    // The reader can open other content or restart the list while the save runs.
    if (signal.aborted) return noteId;
    const currentId = core.getInputs().contentEntityId;
    if (currentId !== submittedContentId) {
      const current = core.resolveContentEntity(currentId);
      if (!isSamePage(contentEntity, current)) return noteId;
      // The first save can give the page a new ID, which resets the selection.
      const { readerChoice } = core.sharedSourceSelection;
      if (
        readerChoice !== choiceAtSubmit &&
        readerChoice?.contentEntityId === submittedContentId
      ) {
        // The load shows its own error, and the saved note does not wait for it.
        yield* Effect.forkDetach(core.selectSource(readerChoice.source), {
          startImmediately: true,
        });
        if (signal.aborted) return noteId;
      } else if (
        sharedResourceIdForSave != null &&
        readerChoice?.contentEntityId !== currentId
      ) {
        core.setState({
          selectedSource: {
            type: "sharedResource",
            sharedResourceId: sharedResourceIdForSave,
          },
        });
      }
    }
    core.deps.globalLogic.setActiveEditorId(null);

    const editor = core.deps.globalLogic.getEditor(DEFAULT_NOTES_EDITOR_ID);
    if (editor) {
      editor.focus();
    }
    return noteId;
  }).pipe(Effect.uninterruptible);
}

/**
 * Saves the unsaved notes again and marks the notes that are saved now.
 * Fails when a note is still not saved.
 */
export async function retryNotesListUnsavedNotes(
  core: Pick<
    NotesListOperationCore,
    "deps" | "getState" | "setState" | "executeTask"
  >,
  noteIds: AnnotationEntity["id"][],
): Promise<void> {
  if (
    noteIds.length === 0 ||
    core.getState().unsavedNotesRetryState === "running"
  ) {
    return;
  }

  const { globalLogic } = core.deps;
  const isSameAccount = trackAccount(() => globalLogic.state);
  let failure: { error: unknown } | undefined;
  await core.executeTask("unsavedNotesRetry", () =>
    Effect.gen(function* () {
      const result = yield* submit(() =>
        globalLogic.retryUnsavedAnnotationSaves(noteIds),
      ).pipe(
        Effect.catch((error) => {
          // The global Logic reported it. The next account does not see it.
          if (!isSameAccount()) return Effect.succeed(null);
          failure = { error };
          return Effect.fail(error);
        }),
      );
      if (!result || !isSameAccount()) return;
      core.setState({
        succeededUnsavedNoteRetryIds: {
          ...core.getState().succeededUnsavedNoteRetryIds,
          ...Object.fromEntries(
            result.succeeded.map((noteId) => [noteId, true]),
          ),
        },
      });
      if (result.failed.length > 0) {
        return yield* Effect.fail(new Error("Some notes could not be saved."));
      }
    }).pipe(Effect.uninterruptible),
  );
  if (failure) throw failure.error;
}

/**
 * Deletes a note after the user confirms. The global Logic reports a failed
 * delete, and the delete finishes also after the list closes.
 */
export function deleteNotesListNote({
  globalLogic,
  confirmation,
  id,
}: {
  globalLogic: NotesListOperationCore["deps"]["globalLogic"];
  confirmation: Pick<ConfirmationDialogPlugin, "request">;
  id: AnnotationEntity["id"];
}): Effect.Effect<void> {
  return Effect.gen(function* () {
    const isSameAccount = trackAccount(() => globalLogic.state);
    const isConfirmed = yield* Effect.promise(() =>
      confirmation.request({
        title: "Delete note",
        description: "Are you sure you want to delete this note?",
        confirmLabel: "Delete",
      }),
    );
    // Only the account that saw the question can confirm it.
    if (!isConfirmed || !isSameAccount()) return;
    yield* Effect.promise(() => globalLogic.deleteAnnotation(id));
  }).pipe(Effect.uninterruptible);
}
