import { getPdfImageSelectorStoragePath } from "@app/common/utils/image-url";
import {
  buildPdfImageIdentity,
  mapPdfImageSelectorContentIdDeterministicSync,
} from "@app/common/features/page-interactions/id-policy";
import type { PdfRasterImage, PdfMetadata } from "../types";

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

export function buildPdfImageStorageObjectPath({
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

export function buildPdfImageSelectorPayload({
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
