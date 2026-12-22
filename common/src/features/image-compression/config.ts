export type UploadImageFileInput = {
  bytes: ArrayBuffer | Uint8Array | string;
  mimeType: string;
  fileName?: string;
};

export function toWebpFileName(fileName: string): string {
  const extensionStart = fileName.lastIndexOf(".");
  const baseName =
    extensionStart > 0 ? fileName.slice(0, extensionStart) : fileName;

  return `${baseName || "image"}.webp`;
}

export function normalizeUploadImageFileName(fileName?: string): string {
  return fileName?.trim().length ? fileName : "image";
}
