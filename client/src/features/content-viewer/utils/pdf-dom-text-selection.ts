function isNodeInsideElement(node: Node | null, element: Element): boolean {
  if (!node) {
    return false;
  }
  if (node === element) {
    return true;
  }
  return element.contains(node);
}

export function clonePdfTextSelectionRange(
  root: Element = document.body,
  selection: Selection | null = window.getSelection(),
): Range | null {
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
    return null;
  }

  const range = selection.getRangeAt(0);
  const commonElement =
    range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
      ? (range.commonAncestorContainer as Element)
      : range.commonAncestorContainer.parentElement;
  const textLayer = commonElement?.closest(".textLayer");
  if (
    !textLayer ||
    !root.contains(textLayer) ||
    !isNodeInsideElement(range.startContainer, textLayer) ||
    !isNodeInsideElement(range.endContainer, textLayer)
  ) {
    return null;
  }

  return range.cloneRange();
}
