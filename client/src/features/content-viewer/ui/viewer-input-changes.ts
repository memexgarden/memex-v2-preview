import type { ContentViewerPageInputs } from "./page-model";

/** Which parts of the viewer new inputs change. */
export function compareViewerInputs({
  previous,
  next,
  ownerChanged,
}: {
  previous: ContentViewerPageInputs;
  next: ContentViewerPageInputs;
  ownerChanged: boolean;
}): {
  documentChanged: boolean;
  notesSourceChanged: boolean;
  /** Only the end of a load uses these values. */
  routeChanged: boolean;
} {
  return {
    documentChanged:
      ownerChanged ||
      previous.contentId !== next.contentId ||
      previous.url !== next.url,
    notesSourceChanged:
      previous.viewerPublicToken !== next.viewerPublicToken ||
      previous.viewerPublicNoteId !== next.viewerPublicNoteId ||
      previous.viewerSharedResourceId !== next.viewerSharedResourceId,
    routeChanged:
      previous.searchParams !== next.searchParams ||
      previous.setSearchParams !== next.setSearchParams ||
      previous.onSavedContentEntityId !== next.onSavedContentEntityId,
  };
}
