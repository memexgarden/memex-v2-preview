import { Effect } from "effect";
import { attempt, attemptWrite } from "../../core/utils/attempt";
import { getGlobalImageAssetPath } from "@app/common/features/image-support/utils/image-url";
import { patchContentEntityMetadata } from "./pdf-content-entity-operations";
import type { PdfSavedCover } from "./pdf-ingestion-helpers";
import type {
  PdfIngestionOperationContext,
  PdfUploadCoverOptions,
  PdfSaveCoverOptions,
  PdfSaveRenderedCoverOptions,
} from "./pdf-ingestion-logic-types";
import { DEFAULT_PDF_COVER_STORAGE_BUCKET } from "./pdf-storage-locations";

type PdfCoverSavingDeps = Pick<
  PdfIngestionOperationContext,
  "storage" | "logger"
>;

export function uploadPdfCoverImage(
  deps: PdfCoverSavingDeps,
  {
    contentEntityId,
    renderedCover,
    patchMetadata = true,
  }: PdfUploadCoverOptions,
): Effect.Effect<PdfSavedCover, unknown> {
  const storagePath = getGlobalImageAssetPath(contentEntityId);
  return Effect.gen(function* () {
    yield* attemptWrite(() =>
      deps.storage.uploadObject({
        bucket: DEFAULT_PDF_COVER_STORAGE_BUCKET,
        path: storagePath,
        bytes: renderedCover.png,
        contentType: "image/png",
        context: "Failed to upload PDF cover image",
      }),
    );

    if (patchMetadata) {
      yield* patchContentEntityMetadata(deps, {
        contentEntityId,
        metadataPatch: { image_url: storagePath },
      });
    }

    return {
      storageBucket: DEFAULT_PDF_COVER_STORAGE_BUCKET,
      storagePath,
      width: renderedCover.width,
      height: renderedCover.height,
      crop: renderedCover.crop,
    };
  });
}

export function savePdfCoverImage(
  deps: PdfCoverSavingDeps,
  {
    contentEntityId,
    renderCoverImage,
    patchMetadata = true,
  }: PdfSaveCoverOptions,
): Effect.Effect<PdfSavedCover, unknown> {
  return attempt(async () => renderCoverImage()).pipe(
    Effect.flatMap((renderedCover) =>
      uploadPdfCoverImage(deps, {
        contentEntityId,
        renderedCover,
        patchMetadata,
      }),
    ),
  );
}

export function savePdfCoverImageBestEffort(
  deps: PdfCoverSavingDeps,
  { jobId, ...input }: PdfSaveCoverOptions & { jobId?: string },
): Effect.Effect<PdfSavedCover | null> {
  return savePdfCoverImage(deps, input).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        deps.logger.warn(
          "[pdf-ingestion-runner] PDF cover image generation failed",
          { jobId, contentEntityId: input.contentEntityId, error },
        );
        return null;
      }),
    ),
  );
}

export function saveRenderedPdfCoverImageBestEffort(
  deps: PdfCoverSavingDeps,
  { contentEntityId, renderedCover, jobId }: PdfSaveRenderedCoverOptions,
): Effect.Effect<PdfSavedCover | null> {
  return uploadPdfCoverImage(deps, { contentEntityId, renderedCover }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        deps.logger.warn(
          "[pdf-ingestion-runner] PDF cover image upload failed",
          { jobId, contentEntityId, error },
        );
        return null;
      }),
    ),
  );
}
