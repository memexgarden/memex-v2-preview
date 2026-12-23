export const DEFAULT_PDF_SOURCE_STORAGE_BUCKET = "pdf-assets";

export const LEGACY_PDF_SOURCE_STORAGE_BUCKET = "images";

export const DEFAULT_PDF_PAGE_ASSET_STORAGE_BUCKET = "pdf-assets";

export const DEFAULT_PDF_COVER_STORAGE_BUCKET = "images";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function getCanonicalPdfSourceStoragePath({
  contentEntityId,
}: {
  contentEntityId: string;
}) {
  return `${contentEntityId}/${contentEntityId}.pdf`;
}

export function getCanonicalPdfContentEntityIdFromSourcePath(
  sourceStoragePath: string,
) {
  if (typeof sourceStoragePath !== "string") {
    return null;
  }

  const [firstSegment] = sourceStoragePath.split("/");
  if (!firstSegment || firstSegment === "pending") {
    return null;
  }

  return UUID_PATTERN.test(firstSegment) ? firstSegment : null;
}
