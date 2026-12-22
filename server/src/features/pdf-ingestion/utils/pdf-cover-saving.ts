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

export async function uploadPdfCoverImage(
  deps: PdfCoverSavingDeps,
  {
    contentEntityId,
    renderedCover,
    patchMetadata = true,
  }: PdfUploadCoverOptions,
): Promise<PdfSavedCover> {
  const storagePath = getGlobalImageAssetPath(contentEntityId);
  await deps.storage.uploadObject({
    bucket: DEFAULT_PDF_COVER_STORAGE_BUCKET,
    path: storagePath,
    bytes: renderedCover.png,
    contentType: "image/png",
    context: "Failed to upload PDF cover image",
  });

  if (patchMetadata) {
    await patchContentEntityMetadata(deps, {
      contentEntityId,
      metadataPatch: {
        image_url: getGlobalImageAssetPath(contentEntityId),
      },
    });
  }

  return {
    storageBucket: DEFAULT_PDF_COVER_STORAGE_BUCKET,
    storagePath,
    width: renderedCover.width,
    height: renderedCover.height,
    crop: renderedCover.crop,
  };
}

export async function savePdfCoverImage(
  deps: PdfCoverSavingDeps,
  {
    contentEntityId,
    renderCoverImage,
    patchMetadata = true,
  }: PdfSaveCoverOptions,
): Promise<PdfSavedCover> {
  const renderedCover = await renderCoverImage();
  return uploadPdfCoverImage(deps, {
    contentEntityId,
    renderedCover,
    patchMetadata,
  });
}

export async function savePdfCoverImageBestEffort(
  deps: PdfCoverSavingDeps,
  {
    contentEntityId,
    renderCoverImage,
    jobId,
    saveCoverImage = (input) => savePdfCoverImage(deps, input),
    patchMetadata = true,
  }: PdfSaveCoverOptions & {
    jobId?: string;
    saveCoverImage?: (input: PdfSaveCoverOptions) => Promise<PdfSavedCover>;
  },
): Promise<PdfSavedCover | null> {
  try {
    return await saveCoverImage({
      contentEntityId,
      renderCoverImage,
      patchMetadata,
    });
  } catch (error) {
    deps.logger.warn(
      "[pdf-ingestion-runner] PDF cover image generation failed",
      { jobId, contentEntityId, error },
    );
    return null;
  }
}

export async function saveRenderedPdfCoverImageBestEffort(
  deps: PdfCoverSavingDeps,
  {
    contentEntityId,
    renderedCover,
    jobId,
    uploadCoverImage = (input) => uploadPdfCoverImage(deps, input),
  }: PdfSaveRenderedCoverOptions,
): Promise<PdfSavedCover | null> {
  try {
    return await uploadCoverImage({
      contentEntityId,
      renderedCover,
    });
  } catch (error) {
    deps.logger.warn("[pdf-ingestion-runner] PDF cover image upload failed", {
      jobId,
      contentEntityId,
      error,
    });
    return null;
  }
}
