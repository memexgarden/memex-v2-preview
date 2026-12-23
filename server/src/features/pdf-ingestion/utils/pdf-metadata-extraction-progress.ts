import type { PdfMetadata } from "../types";

export const PDF_METADATA_EXTRACTION_PAGE_LIMIT = 2;

export const PDF_METADATA_EXTRACTION_MAX_CHARS = 12000;

export const PDF_GENERATED_ABSTRACT_TARGET_WORDS = 200;

export function getPdfMetadataRequiredPageCount(totalPages: number) {
  const parsedTotalPages = Number(totalPages);
  if (!Number.isFinite(parsedTotalPages)) {
    return PDF_METADATA_EXTRACTION_PAGE_LIMIT;
  }

  const wholePageCount = Math.floor(parsedTotalPages);
  if (wholePageCount <= 0) {
    return 0;
  }

  return Math.min(PDF_METADATA_EXTRACTION_PAGE_LIMIT, wholePageCount);
}

export function hasCompletedPdfMetadataExtraction(metadata: PdfMetadata) {
  const llmMetadata = metadata?.pdf_llm_metadata;
  return Boolean(
    llmMetadata &&
    typeof llmMetadata === "object" &&
    !Array.isArray(llmMetadata) &&
    typeof llmMetadata.extracted_at === "string" &&
    llmMetadata.extracted_at.trim().length > 0,
  );
}
