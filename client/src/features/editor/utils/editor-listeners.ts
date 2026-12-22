import type { Editor } from "@tiptap/react";
import { moveIntoEmptyParagraphAfterReference } from "./editor-focus";
import { captureCurrentSelection, type EditorContext } from "./live-editor";

/**
 * Keeps the last selection of the editor, and tells the owner about its focus.
 * Returns the function that stops the listeners.
 */
export function listenToEditorSelection(
  context: Pick<
    EditorContext,
    | "deps"
    | "getEditor"
    | "getInputs"
    | "getLastKnownSelection"
    | "setLastKnownSelection"
  >,
  editor: Editor,
): () => void {
  const keepSelection = () => {
    captureCurrentSelection(context, editor);
  };
  const handleFocus = () => {
    const inputs = context.getInputs();
    if (inputs.context === "notes" && editor.isEditable) {
      context.deps.globalLogic.setActiveEditorId(inputs.editorId);
    }
    context.getInputs().onFocus?.();
    moveIntoEmptyParagraphAfterReference(editor);
  };
  editor.on("selectionUpdate", keepSelection);
  editor.on("blur", keepSelection);
  editor.on("focus", handleFocus);
  return () => {
    editor.off("selectionUpdate", keepSelection);
    editor.off("blur", keepSelection);
    editor.off("focus", handleFocus);
  };
}
