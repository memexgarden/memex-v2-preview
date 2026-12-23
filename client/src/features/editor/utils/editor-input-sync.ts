import type { Content, Editor } from "@tiptap/react";
import type { EditorContext } from "./live-editor";

/** Shows the latest highlight query, edit mode and content in the editor. */
export function showInputsInEditor(
  context: Pick<EditorContext, "deps" | "getInputs">,
  {
    editor,
    runtimeContent,
    canReplaceContent,
  }: {
    editor: Editor;
    runtimeContent: Content | undefined;
    /** False while the queued commands of the editor still run. */
    canReplaceContent: boolean;
  },
) {
  if (context.getInputs().highlightQuery !== undefined) {
    const searchHighlight = editor.extensionManager.extensions.find(
      (extension) => extension.name === "searchHighlight",
    );
    if (searchHighlight) {
      searchHighlight.options.query = context.getInputs().highlightQuery;
    }
    editor.view.dispatch(editor.state.tr);
  }
  // Tiptap emits an update on every setEditable call, which reaches
  // onContentChanged; a host that stores the content then renders again.
  const editable = !!context.getInputs().editable;
  if (editor.isEditable !== editable) editor.setEditable(editable);

  const isActiveEditor =
    context.deps.globalLogic.state.activeEditorId ===
    context.getInputs().editorId;
  const shouldSyncEditorContent =
    canReplaceContent &&
    context.getInputs().isStreaming !== true &&
    !context.getInputs().editable &&
    !isActiveEditor;
  if (
    shouldSyncEditorContent &&
    runtimeContent != null &&
    JSON.stringify(editor.getJSON()) !== JSON.stringify(runtimeContent)
  ) {
    editor.commands.setContent(runtimeContent);
  }
}
