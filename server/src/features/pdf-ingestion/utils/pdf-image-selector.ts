import {
  buildPdfImageIdentity,
  mapPdfImageSelectorContentIdDeterministicSync,
} from "@app/common/features/core/utils/content/content-id-policy";
import {
  getPdfImageSelectorStoragePath,
  getGlobalImageAssetPath,
} from "@app/common/features/image-support/utils/image-url";
import type { PdfRasterImage, PdfMetadata } from "../types";
import type { PdfIngestionOperationContext } from "./pdf-ingestion-logic-types";
import { toBase64 } from "./pdf-raster-images";
import {
  DEFAULT_PDF_PAGE_ASSET_STORAGE_BUCKET,
  DEFAULT_PDF_COVER_STORAGE_BUCKET,
} from "./pdf-storage-locations";

function buildPdfImageSelectorContentId({
  pdfContentEntityId,
  pageNumber,
  imageIndex,
}: {
  pdfContentEntityId: string;
  pageNumber: number;
  imageIndex: number;
}) {
  return mapPdfImageSelectorContentIdDeterministicSync({
    pdfContentEntityId,
    pageNumber,
    imageIndex,
  });
}

function buildPdfImageStorageObjectPath({
  pdfContentEntityId,
  imageSelectorContentEntityId,
}: {
  pdfContentEntityId: string;
  imageSelectorContentEntityId: string;
}) {
  return getPdfImageSelectorStoragePath({
    pdfContentEntityId,
    imageSelectorContentEntityId,
  });
}

function buildPdfImageSelectorPayload({
  pdfContentEntityId,
  pageNumber,
  imageIndex,
  image,
  imagePng,
  position,
}: {
  pdfContentEntityId: string;
  pageNumber: number;
  imageIndex: number;
  image: PdfRasterImage;
  imagePng: Uint8Array;
  position: PdfMetadata;
}) {
  const imageIdentity = buildPdfImageIdentity({
    pdfContentEntityId,
    pageNumber,
    imageIndex,
  });
  const imageSelectorContentEntityId = buildPdfImageSelectorContentId({
    pdfContentEntityId,
    pageNumber,
    imageIndex,
  });
  return {
    data: {
      id: imageSelectorContentEntityId,
      type: "selector" as const,
      selector_type: "image" as const,
      target_id: pdfContentEntityId,
      external_id: imageIdentity,
      color: 1,
      asset_type: "extracted_raster",
      mime_type: "image/png",
      width: image.width,
      height: image.height,
      byte_length: imagePng.byteLength,
      pageStart: pageNumber,
      pageEnd: pageNumber,
      media_index: imageIndex,
      unpdf_image_key: image.key,
      position,
    },
    sourceContentId: pdfContentEntityId,
    skipUserLibrary: true,
    skipBilling: true,
    waitForEnrichment: false,
    waitForIndexing: false,
  };
}

type PdfImageSelectorDeps = Pick<
  PdfIngestionOperationContext,
  "storage" | "saveContentEntityDeps" | "saveContentEntityFn"
>;

export async function saveExtractedPdfImageSelector(
  deps: PdfImageSelectorDeps,
  {
    pdfContentEntityId,
    pageNumber,
    imageIndex,
    image,
    imagePng,
    position,
  }: {
    pdfContentEntityId: string;
    pageNumber: number;
    imageIndex: number;
    image: PdfRasterImage;
    imagePng: Uint8Array;
    position: PdfMetadata;
  },
) {
  const storage = deps.storage;
  const payload = buildPdfImageSelectorPayload({
    pdfContentEntityId,
    pageNumber,
    imageIndex,
    image,
    imagePng,
    position,
  });
  const storageBucket = DEFAULT_PDF_PAGE_ASSET_STORAGE_BUCKET;
  const globalImageStorageBucket = DEFAULT_PDF_COVER_STORAGE_BUCKET;
  const globalImageStoragePath = getGlobalImageAssetPath(payload.data.id);
  const storagePath = buildPdfImageStorageObjectPath({
    pdfContentEntityId,
    imageSelectorContentEntityId: payload.data.id,
  });

  await storage.uploadObject({
    bucket: globalImageStorageBucket,
    path: globalImageStoragePath,
    bytes: imagePng,
    contentType: "image/png",
    context:
      "Failed to upload extracted PDF image selector to global image storage",
  });
  await storage.uploadObject({
    bucket: storageBucket,
    path: storagePath,
    bytes: imagePng,
    contentType: "image/png",
    context: "Failed to upload extracted PDF image selector",
  });

  await deps.saveContentEntityFn(payload, deps.saveContentEntityDeps);

  return {
    id: payload.data.id,
    selectorContentEntityId: payload.data.id,
    storagePath: globalImageStoragePath,
    legacyStoragePath: storagePath,
    dataUrl: `data:image/png;base64,${toBase64(imagePng)}`,
  };
}
