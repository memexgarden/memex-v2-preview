import type { AddMentionOptions } from "../types";
import { insertReferenceContent } from "./insert-editor-reference";
import type { MemexReferenceStorageAttrs } from "./reference-storage";
import {
  getDocumentEndSelection,
  getEmptyParagraphReplacementRange,
  getMeaningfullyEmptyDocumentReplacementRange,
  isValidSelectionRange,
} from "./editor-selection";
import { isMeaningfullyEmpty } from "./editor-document-content";
import {
  captureCurrentSelection,
  type EditorContext,
  getCurrentLiveEditor,
  isCurrentLiveEditor,
  resolveInsertionTarget,
  runProgrammaticEditorMutation,
} from "./live-editor";

/** Adds a reference at the cursor, or at the end when there is no cursor. */
export async function addEditorMention(
  context: Pick<
    EditorContext,
    | "deps"
    | "getSignal"
    | "getEditor"
    | "getInputs"
    | "getLastKnownSelection"
    | "setLastKnownSelection"
  >,
  mention: MemexReferenceStorageAttrs,
  editorRole?: "user" | "assistant",
  options?: AddMentionOptions,
) {
  const initialEditor = getCurrentLiveEditor(context);
  if (!initialEditor) return;
  const shouldAppendToEnd =
    options?.appendIfNotEditable === true && !initialEditor.isEditable;
  if (!initialEditor.isEditable && context.getInputs().editable) {
    initialEditor.setEditable(true);
  }
  if (!isCurrentLiveEditor(context, initialEditor)) {
    return;
  }
  const resolvedEditorRole = editorRole ?? context.getInputs().type ?? "user";
  const currentSelection = captureCurrentSelection(context, initialEditor);
  const hadKnownSelection =
    isValidSelectionRange(initialEditor, currentSelection) &&
    !shouldAppendToEnd;
  const insertionTarget = resolveInsertionTarget(
    context,
    initialEditor,
    hadKnownSelection
      ? (currentSelection ?? undefined)
      : getDocumentEndSelection(initialEditor),
  );
  const emptyParagraphTarget = hadKnownSelection
    ? insertionTarget
    : isMeaningfullyEmpty(initialEditor)
      ? resolveInsertionTarget(context, initialEditor)
      : undefined;
  const emptyParagraphReplacementRange =
    emptyParagraphTarget == null
      ? null
      : (getEmptyParagraphReplacementRange(
          initialEditor,
          emptyParagraphTarget,
        ) ??
        (isMeaningfullyEmpty(initialEditor)
          ? getMeaningfullyEmptyDocumentReplacementRange(initialEditor)
          : null));
  if (!isCurrentLiveEditor(context, initialEditor)) {
    return;
  }

  await insertReferenceContent(context, mention, resolvedEditorRole, {
    rangeToDelete: emptyParagraphReplacementRange ?? undefined,
    insertionTarget,
    insertWithNewParagraph: true,
  });
  if (context.getSignal().aborted) return;
  if (!hadKnownSelection) {
    const editor = getCurrentLiveEditor(context);
    if (editor == null || editor !== initialEditor) {
      return;
    }

    runProgrammaticEditorMutation(context, editor, () => {
      if (!isCurrentLiveEditor(context, editor)) {
        return;
      }
      const endPos = Math.max(1, editor.state.doc.content.size - 1);
      const chain = editor
        .chain()
        .focus(false, { scrollIntoView: false })
        .setTextSelection(endPos)
        .scrollIntoView();
      if (!isCurrentLiveEditor(context, editor)) {
        return;
      }
      chain.run();
      captureCurrentSelection(context, editor);
    });
  }
}
