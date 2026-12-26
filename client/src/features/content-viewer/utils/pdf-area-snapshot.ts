import { arrayBufferToBase64 } from "@app/common/features/core/utils/blob-utils";
import type { RenderCapability } from "@embedpdf/react-pdf-viewer";
import type { Rect } from "@embedpdf/models";
import { Effect } from "effect";
import type { PdfRendererContext } from "./pdf-renderer-types";
import { reportPdfViewerError } from "./pdf-viewer-error-report";
import { runPdfTask } from "./run-pdf-task";

const RENDER_TIMEOUT_MS = 5_000;

export type EmbedPdfImageSnapshot = {
  bytesBase64: string;
  dataUrl: string;
  mimeType: string;
  width: number;
  height: number;
};

function readImageSize(
  dataUrl: string,
): Effect.Effect<{ width: number; height: number }> {
  return Effect.callback((resume) => {
    const image = new Image();
    image.onload = () =>
      resume(
        Effect.succeed({
          width: image.naturalWidth,
          height: image.naturalHeight,
        }),
      );
    image.onerror = () => resume(Effect.succeed({ width: 0, height: 0 }));
    image.src = dataUrl;
  });
}

/** Resolves `null` when the engine cannot render the area in time. */
export function renderEmbedPdfAreaSnapshot(params: {
  render: RenderCapability;
  documentId: string;
  pageIndex: number;
  rect: Rect;
}): Effect.Effect<EmbedPdfImageSnapshot | null, unknown> {
  return Effect.gen(function* () {
    const blob = yield* runPdfTask(() =>
      params.render.forDocument(params.documentId).renderPageRect({
        pageIndex: params.pageIndex,
        rect: params.rect,
        options: {
          imageType: "image/png",
          scaleFactor: 2,
          withAnnotations: false,
        },
      }),
    ).pipe(
      Effect.timeoutOrElse({
        duration: RENDER_TIMEOUT_MS,
        orElse: () => Effect.succeed(null),
      }),
      Effect.catch(() => Effect.succeed(null)),
    );
    if (!blob) return null;

    const bytes = yield* Effect.tryPromise({
      try: () => blob.arrayBuffer(),
      catch: (error) => error,
    });
    const bytesBase64 = arrayBufferToBase64(bytes);
    const mimeType = blob.type || "image/png";
    const dataUrl = `data:${mimeType};base64,${bytesBase64}`;
    return {
      bytesBase64,
      dataUrl,
      mimeType,
      ...(yield* readImageSize(dataUrl)),
    };
  });
}

/** Keeps the image for the upload. A failure does not stop the save of the highlight. */
export function stagePdfImageSnapshot(params: {
  context: Pick<PdfRendererContext, "bgModules" | "events">;
  imageId: string;
  snapshot: EmbedPdfImageSnapshot;
  sourceUrl: string;
  sourceTitle?: string;
  userId: string | undefined;
  isSameAccount: () => boolean;
}): Effect.Effect<void> {
  const { context, imageId, isSameAccount, snapshot, userId } = params;
  return Effect.tryPromise({
    try: () =>
      context.bgModules.imageSupport.uploadImage({
        id: imageId,
        bytes: snapshot.bytesBase64,
        mimeType: snapshot.mimeType,
        skipContentEntitySave: true,
        recoverable: true,
        description: "",
        fileName: `${imageId}.png`,
        isReference: true,
        sourceUrl: params.sourceUrl,
        sourceTitle: params.sourceTitle,
        ...(userId !== undefined && { expectedUserId: userId }),
      }),
    catch: (error) => error,
  }).pipe(
    Effect.map((result) => {
      if (result.staged || !isSameAccount()) return;
      context.events.emitDetached({
        type: "showError",
        errorCategory: "yellow",
        message:
          "Keep this tab open while the highlight image uploads. Memex couldn’t save a copy on this device to retry later.",
      });
    }),
    Effect.catch((error) =>
      Effect.sync(() => {
        if (!isSameAccount()) return;
        // The selector and its cached preview are useful even when this device
        // cannot store a retry. Only selector failures should roll them back.
        reportPdfViewerError({
          context,
          error,
          operation: "pdf-viewer:upload-image",
          message:
            "Couldn’t upload the highlight image. The preview is available in this tab.",
        });
      }),
    ),
  );
}
