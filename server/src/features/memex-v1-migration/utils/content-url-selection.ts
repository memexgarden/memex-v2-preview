import type { MemexV1Document } from "./contracts";
import { stringValue } from "./source-document-values";

function usableUrl(value: unknown): string | null {
  const candidate = stringValue(value);
  if (!candidate) return null;
  try {
    const parsed = new URL(candidate);
    return parsed.protocol === "http:" || parsed.protocol === "https:"
      ? parsed.toString()
      : null;
  } catch {
    return null;
  }
}

export function selectContentUrl(
  metadata: MemexV1Document,
  locators: readonly MemexV1Document[],
): {
  url: string;
  locator: MemexV1Document | null;
  pdfSourceUploadId: string | null;
} | null {
  const validLocators = locators
    .filter(
      (locator) =>
        locator.data.valid !== false &&
        stringValue(locator.data.personalContentMetadata) === metadata.id,
    )
    .sort((left, right) => {
      const leftScore =
        (left.data.primary === true ? 4 : 0) +
        (left.data.locationType === "remote" ? 2 : 0) +
        (left.data.locationScheme === "normalized-url-v1" ? 1 : 0);
      const rightScore =
        (right.data.primary === true ? 4 : 0) +
        (right.data.locationType === "remote" ? 2 : 0) +
        (right.data.locationScheme === "normalized-url-v1" ? 1 : 0);
      return rightScore - leftScore;
    });
  const pdfLocator = validLocators.find(
    (locator) =>
      locator.data.format === "pdf" &&
      stringValue(locator.data.fingerprint) != null,
  );
  if (pdfLocator) {
    const storedPdfUploadId = validLocators
      .filter(
        (locator) =>
          locator.data.format === "pdf" &&
          locator.data.locationScheme === "upload-storage-v1",
      )
      .map((locator) => stringValue(locator.data.location))
      .find((uploadId): uploadId is string => uploadId != null);
    const originalRemoteUrl = validLocators
      .filter(
        (locator) =>
          locator.data.format === "pdf" &&
          locator.data.locationType === "remote",
      )
      .map(
        (locator) =>
          usableUrl(locator.data.originalLocation) ??
          usableUrl(locator.data.location),
      )
      .find(
        (url): url is string =>
          url != null && new URL(url).hostname !== "memex.cloud",
      );
    if (originalRemoteUrl) {
      return {
        url: originalRemoteUrl,
        locator: pdfLocator,
        pdfSourceUploadId: null,
      };
    }
    if (storedPdfUploadId) {
      const originalLocalUrl = validLocators
        .filter(
          (locator) =>
            locator.data.format === "pdf" &&
            locator.data.locationScheme === "upload-storage-v1",
        )
        .map((locator) => stringValue(locator.data.originalLocation))
        .find(
          (url): url is string =>
            url != null && (url.startsWith("file:") || url.startsWith("blob:")),
        );
      return {
        url:
          originalLocalUrl ??
          `file:///memex-v1/${encodeURIComponent(metadata.id)}.pdf`,
        locator: pdfLocator,
        pdfSourceUploadId: storedPdfUploadId,
      };
    }
  }
  const canonicalUrl = usableUrl(metadata.data.canonicalUrl);
  if (canonicalUrl) {
    return {
      url: canonicalUrl,
      locator: validLocators[0] ?? null,
      pdfSourceUploadId: null,
    };
  }
  for (const locator of validLocators) {
    const url =
      usableUrl(locator.data.location) ??
      usableUrl(locator.data.originalLocation);
    if (url) return { url, locator, pdfSourceUploadId: null };
  }
  return null;
}
