import type { Editor } from "@tiptap/react";

/**
 * Takes the focus and the selection from the editor when the user presses the
 * mouse outside it. Returns the function that stops the listener.
 */
export function blurEditorOnOutsideMouseDown({
  wrapper,
  editor,
}: {
  wrapper: HTMLElement;
  editor: Editor;
}): () => void {
  const { ownerDocument } = wrapper;
  const onMouseDown = (event: MouseEvent) => {
    if (event.composedPath().includes(wrapper)) return;
    const selection = ownerDocument.getSelection();
    const hasEditorSelection =
      selection != null &&
      (wrapper.contains(selection.anchorNode) ||
        wrapper.contains(selection.focusNode));
    if (!editor.isFocused && !hasEditorSelection) return;
    editor.view.dom.blur();
    selection?.removeAllRanges();
  };
  ownerDocument.addEventListener("mousedown", onMouseDown, true);
  return () =>
    ownerDocument.removeEventListener("mousedown", onMouseDown, true);
}
