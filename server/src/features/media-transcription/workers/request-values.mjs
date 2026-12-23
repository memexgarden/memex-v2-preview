export function safeJsonParse(value) {
  try {
    return JSON.parse(String(value));
  } catch {
    return null;
  }
}

export function isRecord(value) {
  return typeof value === "object" && value != null && !Array.isArray(value);
}

export function parseIntegerInRange(value, fallback, min, max) {
  const parsed = Number.parseInt(String(value ?? ""), 10);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }

  return Math.min(max, Math.max(min, parsed));
}

export function parseOptionalPositiveInteger(value) {
  const parsed = Number.parseInt(String(value ?? ""), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export function parseBooleanOption(value, fallback) {
  if (typeof value === "boolean") {
    return value;
  }
  if (typeof value !== "string") {
    return fallback;
  }

  const normalized = value.trim().toLowerCase();
  if (normalized === "true") {
    return true;
  }
  if (normalized === "false") {
    return false;
  }

  return fallback;
}

export function parsePositiveIntegerHeader(value, fallback) {
  const parsed = Number.parseInt(String(value ?? ""), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function parsePositiveNumber(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function resolvePublicTranscriptionProvider(payload, includeSpeakerId) {
  const rawProvider =
    typeof payload?.transcriptionProvider === "string"
      ? payload.transcriptionProvider.trim().toLowerCase()
      : typeof payload?.provider === "string"
        ? payload.provider.trim().toLowerCase()
        : "";

  if (!rawProvider) {
    return {
      provider: includeSpeakerId ? "xai" : "groq",
      isExplicit: false,
    };
  }

  if (
    rawProvider === "groq" ||
    rawProvider === "xai" ||
    rawProvider === "elevenlabs"
  ) {
    return {
      provider: rawProvider,
      isExplicit: true,
    };
  }

  return {
    error: `Unsupported transcriptionProvider "${rawProvider}"`,
  };
}

export function getMediaBytesPayload(payload) {
  if (!payload || typeof payload !== "object") {
    return null;
  }
  if (
    typeof payload.mediaBase64 !== "string" ||
    payload.mediaBase64.trim().length === 0 ||
    typeof payload.mimeType !== "string" ||
    payload.mimeType.trim().length === 0
  ) {
    return null;
  }

  return {
    bytes: Buffer.from(payload.mediaBase64, "base64"),
    mimeType: payload.mimeType.trim(),
    fileName:
      typeof payload.fileName === "string" && payload.fileName.trim().length > 0
        ? payload.fileName.trim()
        : null,
  };
}
