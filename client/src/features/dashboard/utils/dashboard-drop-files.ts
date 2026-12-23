export function isKindleClippingsDropFile(file: File): boolean {
  const normalizedName = file.name.toLowerCase();
  return (
    normalizedName.endsWith(".txt") && normalizedName.includes("clippings")
  );
}

export function getSupportedImageMimeType(
  file: Pick<File, "type" | "name">,
): string | null {
  const normalizedMimeType = file.type?.split(";")[0].trim().toLowerCase();

  if (normalizedMimeType === "image/jpg") {
    return "image/jpeg";
  }

  if (
    normalizedMimeType === "image/png" ||
    normalizedMimeType === "image/jpeg" ||
    normalizedMimeType === "image/gif" ||
    normalizedMimeType === "image/webp" ||
    normalizedMimeType === "image/svg+xml"
  ) {
    return normalizedMimeType;
  }

  const lowerFileName = file.name.toLowerCase();
  if (lowerFileName.endsWith(".png")) {
    return "image/png";
  }
  if (lowerFileName.endsWith(".jpg") || lowerFileName.endsWith(".jpeg")) {
    return "image/jpeg";
  }
  if (lowerFileName.endsWith(".gif")) {
    return "image/gif";
  }
  if (lowerFileName.endsWith(".webp")) {
    return "image/webp";
  }
  if (lowerFileName.endsWith(".svg")) {
    return "image/svg+xml";
  }

  return null;
}

export function isSupportedPdfFile(file: Pick<File, "type" | "name">): boolean {
  const normalizedMimeType = file.type?.split(";")[0].trim().toLowerCase();
  return (
    normalizedMimeType === "application/pdf" ||
    file.name.toLowerCase().endsWith(".pdf")
  );
}
