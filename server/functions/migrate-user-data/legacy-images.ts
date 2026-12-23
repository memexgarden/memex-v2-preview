import { DEFAULT_LEGACY_IMAGE_WORKER_URL } from "./migration-constants.ts";

export function normalizeLegacyReferenceId(candidate: unknown): string | null {
  if (typeof candidate !== "string") {
    return null;
  }
  const trimmed = candidate.trim();
  if (trimmed === "" || trimmed === "null") {
    return null;
  }
  return trimmed;
}

export function parseLegacyImageIdentifier(identifier: string): {
  legacyId: string;
  extension: string | null;
} {
  let sourceIdentifier = identifier.trim();
  try {
    const url = new URL(sourceIdentifier);
    sourceIdentifier =
      url.searchParams.get("id") ??
      url.pathname.split("/").filter(Boolean).pop() ??
      sourceIdentifier;
  } catch {
    // Bare legacy IDs and storage object names are the normal case.
  }
  const normalizedIdentifier = sourceIdentifier.split("?")[0].split("#")[0];
  const fileName =
    normalizedIdentifier.split("/").pop() ?? normalizedIdentifier;
  const lastDotIndex = fileName.lastIndexOf(".");
  if (lastDotIndex <= 0) {
    return { legacyId: fileName, extension: null };
  }
  const legacyId = fileName.slice(0, lastDotIndex);
  const extension = fileName.slice(lastDotIndex + 1).toLowerCase();
  return {
    legacyId,
    extension: extension === "svg+xml" ? "svg" : extension,
  };
}

export function normalizeImageMimeType(candidate: unknown): string | null {
  if (typeof candidate !== "string") {
    return null;
  }
  const normalized = candidate.split(";")[0].trim().toLowerCase();
  if (normalized === "image/jpg") {
    return "image/jpeg";
  }
  if (normalized === "image/svg") {
    return "image/svg+xml";
  }
  if (
    normalized === "image/jpeg" ||
    normalized === "image/png" ||
    normalized === "image/webp" ||
    normalized === "image/gif" ||
    normalized === "image/svg+xml"
  ) {
    return normalized;
  }
  return null;
}

export function inferImageMimeTypeFromExtension(
  extension: string | null | undefined,
): string | null {
  if (!extension) {
    return null;
  }
  const normalizedExtension = extension.toLowerCase();
  if (normalizedExtension === "jpg" || normalizedExtension === "jpeg") {
    return "image/jpeg";
  }
  if (normalizedExtension === "png") {
    return "image/png";
  }
  if (normalizedExtension === "webp") {
    return "image/webp";
  }
  if (normalizedExtension === "gif") {
    return "image/gif";
  }
  if (normalizedExtension === "svg" || normalizedExtension === "svg+xml") {
    return "image/svg+xml";
  }
  return null;
}

export function inferImageMimeTypeFromBytes(
  content: Uint8Array,
): string | null {
  if (
    content.length >= 8 &&
    content[0] === 0x89 &&
    content[1] === 0x50 &&
    content[2] === 0x4e &&
    content[3] === 0x47 &&
    content[4] === 0x0d &&
    content[5] === 0x0a &&
    content[6] === 0x1a &&
    content[7] === 0x0a
  ) {
    return "image/png";
  }

  if (
    content.length >= 3 &&
    content[0] === 0xff &&
    content[1] === 0xd8 &&
    content[2] === 0xff
  ) {
    return "image/jpeg";
  }

  if (
    content.length >= 6 &&
    content[0] === 0x47 &&
    content[1] === 0x49 &&
    content[2] === 0x46 &&
    content[3] === 0x38 &&
    (content[4] === 0x37 || content[4] === 0x39) &&
    content[5] === 0x61
  ) {
    return "image/gif";
  }

  if (
    content.length >= 12 &&
    content[0] === 0x52 &&
    content[1] === 0x49 &&
    content[2] === 0x46 &&
    content[3] === 0x46 &&
    content[8] === 0x57 &&
    content[9] === 0x45 &&
    content[10] === 0x42 &&
    content[11] === 0x50
  ) {
    return "image/webp";
  }

  const preview = new TextDecoder()
    .decode(content.slice(0, 2048))
    .trimStart()
    .toLowerCase();
  if (
    preview.startsWith("<svg") ||
    (preview.startsWith("<?xml") && preview.includes("<svg"))
  ) {
    return "image/svg+xml";
  }

  return null;
}

export async function downloadLegacyImageAsset(legacyImageId: string): Promise<{
  content: Uint8Array;
  contentType: string | null;
}> {
  const workerUrl = (
    process.env.MEMEX_V1_IMAGE_WORKER_URL ?? DEFAULT_LEGACY_IMAGE_WORKER_URL
  ).replace(/\/+$/, "");
  const response = await fetch(
    `${workerUrl}/images/get?id=${encodeURIComponent(legacyImageId)}`,
  );
  if (!response.ok) {
    throw new Error(
      `Legacy image download failed (${response.status}) for ${legacyImageId}`,
    );
  }

  const content = new Uint8Array(await response.arrayBuffer());
  if (content.length === 0) {
    throw new Error(`Legacy image ${legacyImageId} was empty`);
  }

  return {
    content,
    contentType: normalizeImageMimeType(response.headers.get("content-type")),
  };
}

export function normalizeLegacyImageReferenceId(
  candidate: unknown,
): string | null {
  const normalized = normalizeLegacyReferenceId(candidate);
  if (!normalized) {
    return null;
  }
  return parseLegacyImageIdentifier(normalized).legacyId;
}

export function normalizePotentialImageLegacyReferenceId(
  candidate: unknown,
): string | null {
  const normalized = normalizeLegacyReferenceId(candidate);
  if (!normalized) {
    return null;
  }
  const hasImageSuffix =
    /\.(png|jpe?g|webp|gif|svg(?:\+xml)?)(?:[?#].*)?$/i.test(normalized);
  if (!hasImageSuffix) {
    return normalized;
  }
  return parseLegacyImageIdentifier(normalized).legacyId;
}
