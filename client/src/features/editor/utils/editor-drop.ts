import { extractImageUrlFromElement } from "../drag-image-utils";
import {
  normalizeDroppedImageUrl,
  showUnsupportedImageDropError,
} from "../dropped-image-utils";
import { insertAndUploadImage } from "./editor-image-upload";
import { insertReferenceContent } from "./insert-editor-reference";
import { type EditorContext, getCurrentLiveEditor } from "./live-editor";

/** Handles a dropped Memex reference or image, and returns true for them. */
export function handleEditorDrop(
  context: Pick<
    EditorContext,
    | "deps"
    | "getEditor"
    | "getInputs"
    | "getLastKnownSelection"
    | "setLastKnownSelection"
    | "registerCleanup"
  >,
  {
    view,
    event,
    draggedPageImageUrl,
    onImageDropEnd,
  }: {
    view: {
      posAtCoords: (coords: {
        left: number;
        top: number;
      }) => { pos: number } | null;
    };
    event: DragEvent;
    /** The image of the page that the user drags, when there is one. */
    draggedPageImageUrl: string | null;
    onImageDropEnd: () => void;
  },
): boolean {
  const editor = getCurrentLiveEditor(context);
  if (!editor) return false;
  const memexRefData = event.dataTransfer?.getData(
    "application/x-memex-reference",
  );
  if (memexRefData) {
    try {
      const { contentId } = JSON.parse(memexRefData);
      const dropPos = view.posAtCoords({
        left: event.clientX,
        top: event.clientY,
      })?.pos;
      if (dropPos != null) {
        event.preventDefault();
        event.stopPropagation();
        editor.commands.setTextSelection(dropPos);
        void insertReferenceContent(
          context,
          { contentId },
          context.getInputs().type ?? "user",
        );
        return true;
      }
    } catch (error) {
      context.deps.services.logger.error("Failed to parse Memex drag data", {
        error,
      });
    }
  }
  const files = event.dataTransfer?.files;
  const imageFiles = files
    ? Array.from(files).filter((file) => file.type.startsWith("image/"))
    : [];
  const usableFiles = imageFiles.filter((file) => file.size > 0);
  const rememberedUrl = draggedPageImageUrl ?? undefined;
  let imageUrl: string | undefined;
  let detectedImageSourceUrl = rememberedUrl;
  if (imageFiles.length === 0) {
    imageUrl = extractImageUrlFromElement(
      document.elementFromPoint(event.clientX, event.clientY),
    );
    detectedImageSourceUrl = imageUrl ?? rememberedUrl;
  }
  imageUrl ??= normalizeDroppedImageUrl(
    rememberedUrl ||
      event.dataTransfer?.getData("text/uri-list") ||
      event.dataTransfer?.getData("text/plain"),
  );
  if (usableFiles.length === 0 && !imageUrl) {
    onImageDropEnd();
    if (imageFiles.length > 0 || detectedImageSourceUrl) {
      event.preventDefault();
      event.stopPropagation();
      if (context.getInputs().events) {
        showUnsupportedImageDropError(
          context.getInputs().events,
          context.deps.services.logger,
        );
      }
      return true;
    }
    return false;
  }
  const dropPos = view.posAtCoords({
    left: event.clientX,
    top: event.clientY,
  })?.pos;
  event.preventDefault();
  event.stopPropagation();
  for (const file of usableFiles) {
    void insertAndUploadImage(context, {
      file,
      insertAt: dropPos,
      originalUrl: imageUrl,
    });
  }
  onImageDropEnd();
  return true;
}
