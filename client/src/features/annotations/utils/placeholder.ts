const placeholderSelector = ".annotator-placeholder";

/**
 * Return true if `node` is inside a placeholder element created with `createPlaceholder`.
 *
 * This is typically used to test if a highlight element associated with an
 * anchor is inside a placeholder.
 */
export function isInPlaceholder(node: Node): boolean {
  if (!node.parentElement) {
    return false;
  }
  return node.parentElement.closest(placeholderSelector) !== null;
}
