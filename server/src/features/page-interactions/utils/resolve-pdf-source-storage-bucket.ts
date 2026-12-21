const DEFAULT_PDF_SOURCE_STORAGE_BUCKET = "pdf-assets";

export function resolvePdfSourceStorageBucket(): string {
  const nodeValue = (
    globalThis as {
      process?: {
        env?: Record<string, string | undefined>;
      };
    }
  ).process?.env?.PDF_SOURCE_STORAGE_BUCKET?.trim();
  if (nodeValue) {
    return nodeValue;
  }

  return DEFAULT_PDF_SOURCE_STORAGE_BUCKET;
}
