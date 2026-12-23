import { Effect } from "effect";
import type {
  AnnotationEntity,
  ContentEntity,
} from "@app/common/features/page-interactions/types";
import { DEFAULT_NOTES_EDITOR_ID } from "../types";
import type { NotesListOperationCore } from "./notes-list-operation-core";

const attempt = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error) => error });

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

/**
 * Saves the content of the active editor as a new or edited note: as a
 * reply of an annotation, into the writable shared source, or as the
 * user's own note. Returns the note id, or nothing when no note is saved.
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
  >,
  props: {
    id?: string;
    onNewNoteId?: (noteId: AnnotationEntity["id"]) => void;
    saveAsPrivate?: boolean;
  },
): Promise<AnnotationEntity["id"] | undefined> {
  return Effect.runPromise(
    Effect.suspend(() => {
      const { contentEntityId } = core.getInputs();
      const contentEntity = core.resolveContentEntity(contentEntityId);
      return contentEntity
        ? saveNoteOfContent({ core, props, contentEntityId, contentEntity })
        : Effect.fail(new Error("No content data found"));
    }),
  );
}

function saveNoteOfContent({
  core,
  props,
  contentEntityId,
  contentEntity,
}: {
  core: Parameters<typeof saveNotesListNote>[0];
  props: Parameters<typeof saveNotesListNote>[1];
  contentEntityId: ReturnType<
    NotesListOperationCore["getInputs"]
  >["contentEntityId"];
  contentEntity: ContentEntity;
}): Effect.Effect<AnnotationEntity["id"] | undefined, unknown> {
  return Effect.gen(function* () {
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
    let existingId: string | undefined;
    let noteId = props.id;
    if (props.id) {
      core.setEditMode(props.id, "view");
      existingId = core.deps.globalLogic.state.contentEntities?.[props.id]?.id;
    } else {
      noteId = yield* attempt(() =>
        core.deps.globalLogic.generateContentId("annotation"),
      );
      props.onNewNoteId?.(noteId);
    }
    // oxlint-disable-next-line architecture/logic-signal -- Rule W: the user's note save reads the editor content also after the notes list closes.
    const activeEditorId = core.deps.globalLogic.getActiveEditor();
    const content = activeEditorId?.getEditorJSONState();
    const isEmpty = activeEditorId?.isEmpty();
    if (isEmpty) {
      return;
    }
    if (!content) {
      return;
    }

    if (activeEditorId?.getEditorId() === DEFAULT_NOTES_EDITOR_ID) {
      activeEditorId?.clearContent();
    }

    const privacy = props.saveAsPrivate === true ? { private: true } : {};
    const isReply = contentEntity.type === "annotation";
    const isShared =
      sharedResourceIdForSave != null || referenceCacheKeyForSave != null;
    const options = isReply
      ? {
          referenceCacheKey: referenceCacheKeyForSave,
          skipAutoSourceReference: true,
          ...privacy,
        }
      : isShared
        ? {
            sharedResourceId: sharedResourceIdForSave,
            referenceCacheKey: referenceCacheKeyForSave,
            ...privacy,
          }
        : props.saveAsPrivate === true
          ? privacy
          : undefined;
    yield* attempt(() =>
      // oxlint-disable-next-line architecture/logic-signal -- Rule W: the user's note is saved also after the notes list closes.
      core.deps.globalLogic.saveNoteToPage(
        content,
        contentEntity.id,
        noteId,
        !!existingId,
        options,
      ),
    );
    if (core.getSignal().aborted) return noteId;
    const currentId = core.getInputs().contentEntityId;
    if (currentId !== contentEntityId) {
      const current = core.resolveContentEntity(currentId);
      if (!isSamePage(contentEntity, current)) return noteId;
      // The first save can give the page a new ID, which resets the selection.
      if (sharedResourceIdForSave != null) {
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
  });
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

  let failure: { error: unknown } | undefined;
  await core.executeTask("unsavedNotesRetry", async () => {
    const result = await core.deps.globalLogic
      .retryUnsavedAnnotationSaves(noteIds)
      .catch((error) => {
        failure = { error };
        throw error;
      });
    core.setState({
      succeededUnsavedNoteRetryIds: {
        ...core.getState().succeededUnsavedNoteRetryIds,
        ...Object.fromEntries(result.succeeded.map((noteId) => [noteId, true])),
      },
    });
    if (result.failed.length > 0) {
      throw new Error("Some notes could not be saved.");
    }
  });
  if (failure) throw failure.error;
}
