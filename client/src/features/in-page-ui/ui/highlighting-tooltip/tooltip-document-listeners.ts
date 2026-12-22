/**
 * Adds the selection, keyboard and pointer listeners of the tooltip to the
 * document, and returns the function that removes them.
 */
export function bindTooltipDocumentListeners(params: {
  ownerDocument: Document;
  handleSelection: (event: Event) => void;
  handleKeyboardShortcut: (event: KeyboardEvent) => void;
  handleModifierKeyUp: (event: KeyboardEvent) => void;
  handlePendingPdfImagePointerDown: (event: PointerEvent) => void;
}): () => void {
  const { ownerDocument, handleSelection } = params;
  const selectionEvents = [
    "mouseup",
    "keyup",
    "selectionchange",
    "touchstart",
    "touchend",
  ];
  const handleKeyDown = (event: KeyboardEvent) =>
    params.handleKeyboardShortcut(event);
  const handleKeyUp = (event: KeyboardEvent) =>
    params.handleModifierKeyUp(event);
  const handlePointerDown = (event: PointerEvent) =>
    params.handlePendingPdfImagePointerDown(event);

  for (const event of selectionEvents) {
    ownerDocument.addEventListener(event, handleSelection);
  }
  ownerDocument.addEventListener("keydown", handleKeyDown, true);
  ownerDocument.addEventListener("keyup", handleKeyUp, true);
  ownerDocument.addEventListener("pointerdown", handlePointerDown, true);
  return () => {
    for (const event of selectionEvents) {
      ownerDocument.removeEventListener(event, handleSelection);
    }
    ownerDocument.removeEventListener("keydown", handleKeyDown, true);
    ownerDocument.removeEventListener("keyup", handleKeyUp, true);
    ownerDocument.removeEventListener("pointerdown", handlePointerDown, true);
  };
}
