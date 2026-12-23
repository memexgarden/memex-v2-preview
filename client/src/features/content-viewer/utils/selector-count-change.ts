/**
 * A PDF draws its highlights again for each new count. Another document draws
 * them itself, except for the first ones.
 */
export function shouldRerenderHighlightsForSelectorCount({
  hasDocumentRendered,
  isPdfDocument,
  previousSelectorCount,
  selectorCount,
}: {
  hasDocumentRendered: boolean;
  isPdfDocument: boolean;
  previousSelectorCount: number;
  selectorCount: number;
}): boolean {
  return (
    hasDocumentRendered &&
    selectorCount > 0 &&
    (isPdfDocument
      ? selectorCount !== previousSelectorCount
      : previousSelectorCount === 0)
  );
}
