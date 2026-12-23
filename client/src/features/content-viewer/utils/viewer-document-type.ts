/** Marks the page with the type of the shown document. Returns the undo. */
export function applyViewerDocumentType(
  documentType: string | null,
): (() => void) | void {
  if (!documentType) {
    delete document.body.dataset.memexViewerDocumentType;
    return;
  }

  document.body.dataset.memexViewerDocumentType = documentType;
  return () => {
    delete document.body.dataset.memexViewerDocumentType;
  };
}
