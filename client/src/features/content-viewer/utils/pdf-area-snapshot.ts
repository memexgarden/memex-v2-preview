import { arrayBufferToBase64 } from "@app/common/features/core/utils/blob-utils";
import type { RenderCapability } from "@embedpdf/react-pdf-viewer";
import type { Rect } from "@embedpdf/models";
import type { PdfRendererContext } from "./pdf-renderer-types";
import { reportPdfViewerError } from "./pdf-viewer-error-report";

export type EmbedPdfImageSnapshot = {
  bytesBase64: string;
  dataUrl: string;
  mimeType: string;
  width: number;
  height: number;
};

async function blobToEmbedPdfImageSnapshot(
  blob: Blob,
): Promise<EmbedPdfImageSnapshot> {
  const bytesBase64 = arrayBufferToBase64(await blob.arrayBuffer());
  const mimeType = blob.type || "image/png";
  const dataUrl = `data:${mimeType};base64,${bytesBase64}`;
  const dimensions = await new Promise<{ width: number; height: number }>(
    (resolve) => {
      const image = new Image();
      image.onload = () => {
        resolve({
          width: image.naturalWidth,
          height: image.naturalHeight,
        });
      };
      image.onerror = () => resolve({ width: 0, height: 0 });
      image.src = dataUrl;
    },
  );

  return {
    bytesBase64,
    dataUrl,
    mimeType,
    width: dimensions.width,
    height: dimensions.height,
  };
}

export function renderEmbedPdfAreaSnapshot(params: {
  render: RenderCapability;
  documentId: string;
  pageIndex: number;
  rect: Rect;
}): Promise<EmbedPdfImageSnapshot | null> {
  return new Promise<Blob | null>((resolve) => {
    const timeoutId = window.setTimeout(() => {
      resolve(null);
    }, 5_000);
    const task = params.render.forDocument(params.documentId).renderPageRect({
      pageIndex: params.pageIndex,
      rect: params.rect,
      options: {
        imageType: "image/png",
        scaleFactor: 2,
        withAnnotations: false,
      },
    });
    task.wait(
      (blob) => {
        window.clearTimeout(timeoutId);
        resolve(blob);
      },
      () => {
        window.clearTimeout(timeoutId);
        resolve(null);
      },
    );
  }).then((blob) => (blob ? blobToEmbedPdfImageSnapshot(blob) : null));
}

export async function stagePdfImageSnapshot(params: {
  context: Pick<PdfRendererContext, "bgModules" | "events">;
  imageId: string;
  snapshot: EmbedPdfImageSnapshot;
  sourceUrl: string;
  sourceTitle?: string;
}): Promise<void> {
  try {
    const result = await params.context.bgModules.imageSupport.uploadImage({
      id: params.imageId,
      bytes: params.snapshot.bytesBase64,
      mimeType: params.snapshot.mimeType,
      skipContentEntitySave: true,
      recoverable: true,
      description: "",
      fileName: `${params.imageId}.png`,
      isReference: true,
      sourceUrl: params.sourceUrl,
      sourceTitle: params.sourceTitle,
    });
    if (!result.staged) {
      params.context.events.emitDetached({
        type: "showError",
        errorCategory: "yellow",
        message:
          "Keep this tab open while the highlight image uploads. Memex couldn’t save a copy on this device to retry later.",
      });
    }
  } catch (error) {
    // The selector and its cached preview are useful even when this device
    // cannot store a retry. Only selector failures should roll them back.
    reportPdfViewerError({
      context: params.context,
      error,
      operation: "pdf-viewer:upload-image",
      message:
        "Couldn’t upload the highlight image. The preview is available in this tab.",
    });
  }
}
