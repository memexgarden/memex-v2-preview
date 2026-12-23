export function encodeBytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(binary);
}

function normalizePdfSourceFileNameCandidate(
  candidate?: string | null,
): string | null {
  const trimmed = candidate?.trim();
  if (!trimmed) {
    return null;
  }
  const basename = trimmed.split(/[\\/]/).pop()?.trim();
  if (!basename || basename === "." || basename === "..") {
    return null;
  }
  return basename;
}

function decodeContentDispositionFileNameValue(raw: string): string | null {
  const unquoted =
    raw.startsWith('"') && raw.endsWith('"') && raw.length >= 2
      ? raw.slice(1, -1)
      : raw;
  if (!unquoted) {
    return null;
  }

  const encodedPart = unquoted.includes("''")
    ? unquoted.split("''").slice(1).join("''")
    : unquoted;
  try {
    return decodeURIComponent(encodedPart);
  } catch {
    return encodedPart;
  }
}

function extractPdfSourceFileNameFromContentDisposition(
  contentDisposition: string | null | undefined,
): string | null {
  if (!contentDisposition) {
    return null;
  }

  const filenameStarMatch = contentDisposition.match(
    /filename\*\s*=\s*([^;]+)/i,
  );
  if (filenameStarMatch?.[1]) {
    const decoded = decodeContentDispositionFileNameValue(
      filenameStarMatch[1].trim(),
    );
    const normalized = normalizePdfSourceFileNameCandidate(decoded);
    if (normalized) {
      return normalized;
    }
  }

  const filenameMatch = contentDisposition.match(/filename\s*=\s*([^;]+)/i);
  if (filenameMatch?.[1]) {
    const decoded = decodeContentDispositionFileNameValue(
      filenameMatch[1].trim(),
    );
    const normalized = normalizePdfSourceFileNameCandidate(decoded);
    if (normalized) {
      return normalized;
    }
  }

  return null;
}

export function inferPdfSourceFileName(params: {
  contentDisposition?: string | null;
  sourceUrl: string;
}): string | null {
  const fromHeader = extractPdfSourceFileNameFromContentDisposition(
    params.contentDisposition,
  );
  if (fromHeader) {
    return fromHeader;
  }

  try {
    const parsedUrl = new URL(params.sourceUrl);
    const lastSegment = parsedUrl.pathname.split("/").pop();
    if (!lastSegment) {
      return null;
    }
    return normalizePdfSourceFileNameCandidate(decodeURIComponent(lastSegment));
  } catch {
    return null;
  }
}
