import {
  extractImageUrlFromElement,
  isDragFromMemexUi,
  MEMEX_IN_PAGE_UI_HOST_ID,
} from "../drag-image-utils";

/**
 * Tells which image of the page the user drags, and `null` when the drag has no
 * page image or ended. Returns the function that stops the listener.
 */
export function listenToPageImageDrags(
  onImageChange: (imageUrl: string | null) => void,
): () => void {
  const handleDragStart = (event: DragEvent) => {
    const shadowHost = document.getElementById(MEMEX_IN_PAGE_UI_HOST_ID);
    if (isDragFromMemexUi(event, shadowHost)) {
      onImageChange(null);
      return;
    }
    const target = event.target instanceof Element ? event.target : null;
    onImageChange(extractImageUrlFromElement(target) ?? null);
  };
  const handleDragEnd = () => onImageChange(null);
  document.addEventListener("dragstart", handleDragStart, true);
  document.addEventListener("dragend", handleDragEnd, true);
  return () => {
    document.removeEventListener("dragstart", handleDragStart, true);
    document.removeEventListener("dragend", handleDragEnd, true);
  };
}
