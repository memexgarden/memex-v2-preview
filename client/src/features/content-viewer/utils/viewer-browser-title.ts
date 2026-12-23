/**
 * Shows the document title in the browser tab, or restores the previous title
 * when there is none. Returns the title to restore later.
 */
export function showViewerBrowserTitle({
  documentTitle,
  previousTitle,
}: {
  documentTitle: string | null | undefined;
  previousTitle: string | null;
}): string | null {
  const title = documentTitle?.trim();
  if (!title) {
    if (previousTitle != null) {
      document.title = previousTitle;
    }
    return null;
  }

  const titleToRestore = previousTitle ?? document.title;
  document.title = title;
  return titleToRestore;
}
