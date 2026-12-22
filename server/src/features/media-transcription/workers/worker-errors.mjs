import { isRecord } from "./request-values.mjs";

const NO_AUDIO_STREAM_ERROR_SIGNATURES = [
  ["missing audio stream"],
  ["stream map '0:a:0' matches no streams"],
  ["failed to set value '0:a:0' for option 'map'"],
  ["matches no streams", "0:a:0"],
  ["ffmpeg audio extraction failed", "matches no streams"],
];

export function normalizeErrorBodySnippet(body) {
  const normalized = String(body ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (normalized.length <= 800) {
    return normalized;
  }

  return `${normalized.slice(0, 800)}...`;
}

export function serializeErrorDetails(error, depth = 0) {
  if (depth >= 4) {
    return {
      message: "Error cause chain truncated",
    };
  }

  if (error instanceof GroqUpstreamError) {
    return {
      name: error.name,
      message: error.message,
      status: error.status,
      requestId: error.requestId,
      region: error.region,
      cfRay: error.cfRay,
      bodySnippet: normalizeErrorBodySnippet(error.body),
      stack: error.stack ?? null,
    };
  }

  if (error instanceof DeepInfraUpstreamError) {
    return {
      name: error.name,
      message: error.message,
      status: error.status,
      requestId: error.requestId,
      bodySnippet: normalizeErrorBodySnippet(error.body),
      stack: error.stack ?? null,
    };
  }

  if (error instanceof Error) {
    return {
      name: error.name,
      message: error.message,
      stack: error.stack ?? null,
      cause:
        error.cause != null
          ? serializeErrorCauseDetails(error.cause, depth + 1)
          : null,
    };
  }

  if (typeof error === "object" && error != null) {
    return serializeErrorCauseDetails(error, depth + 1);
  }

  return {
    message: String(error),
  };
}

function serializeErrorCauseDetails(value, depth = 0) {
  if (depth >= 4) {
    return {
      message: "Error cause chain truncated",
    };
  }

  if (value instanceof Error) {
    return serializeErrorDetails(value, depth + 1);
  }

  if (Array.isArray(value)) {
    return value.map((entry) => serializeErrorCauseDetails(entry, depth + 1));
  }

  if (typeof value === "object" && value != null) {
    try {
      return Object.fromEntries(
        Object.entries(value).map(([key, entry]) => [
          key,
          serializeErrorCauseDetails(entry, depth + 1),
        ]),
      );
    } catch {
      return {
        message: String(value),
      };
    }
  }

  return value;
}

export function createStageError(stage, error, details = {}) {
  const errorDetails = serializeErrorDetails(error);
  const message =
    typeof errorDetails.message === "string" && errorDetails.message.length > 0
      ? `${stage}: ${errorDetails.message}`
      : stage;

  return new Error(message, {
    cause: {
      stage,
      details,
      error: errorDetails,
    },
  });
}

function collectNormalizedErrorTexts(value, visited = new Set()) {
  if (value == null) {
    return [];
  }

  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    return normalized.length > 0 ? [normalized] : [];
  }

  if (typeof value !== "object") {
    return [String(value).trim().toLowerCase()].filter(
      (text) => text.length > 0,
    );
  }

  if (visited.has(value)) {
    return [];
  }
  visited.add(value);

  if (value instanceof Error) {
    return [
      ...collectNormalizedErrorTexts(value.message, visited),
      ...collectNormalizedErrorTexts(value.cause, visited),
    ];
  }

  return Object.values(value).flatMap((entry) =>
    collectNormalizedErrorTexts(entry, visited),
  );
}

export function isMissingAudioStreamError(errorOrMessage) {
  const normalizedText = collectNormalizedErrorTexts(errorOrMessage).join("\n");
  if (!normalizedText) {
    return false;
  }

  return NO_AUDIO_STREAM_ERROR_SIGNATURES.some((signature) =>
    signature.every((pattern) =>
      normalizedText.includes(pattern.toLowerCase()),
    ),
  );
}

function createMissingAudioStreamError(stage, details = {}) {
  return createStageError(stage, new Error("Missing audio stream"), details);
}

export function normalizeMissingAudioStreamError(error, stage, details = {}) {
  if (!isMissingAudioStreamError(error)) {
    return error;
  }

  return createMissingAudioStreamError(stage, details);
}

export function resolveErrorStage(error) {
  if (!(error instanceof Error)) {
    return null;
  }

  const cause = error.cause;
  if (!cause || typeof cause !== "object") {
    return null;
  }

  return typeof cause.stage === "string" ? cause.stage : null;
}

export function createTimeoutError(message) {
  const error = new Error(message);
  error.name = "TimeoutError";
  return error;
}

export class GroqUpstreamError extends Error {
  constructor(
    status,
    body,
    requestId = null,
    region = null,
    cfRay = null,
    retryAfterMs = null,
  ) {
    super(body);
    this.name = "GroqUpstreamError";
    this.status = status;
    this.body = body;
    this.requestId = requestId;
    this.region = region;
    this.cfRay = cfRay;
    this.retryAfterMs = retryAfterMs;
  }
}

export class DeepInfraUpstreamError extends Error {
  constructor(status, body, requestId = null) {
    super(body);
    this.name = "DeepInfraUpstreamError";
    this.status = status;
    this.body = body;
    this.requestId = requestId;
  }
}

export class ElevenLabsUpstreamError extends Error {
  constructor(status, body, requestId = null) {
    super(body);
    this.name = "ElevenLabsUpstreamError";
    this.status = status;
    this.body = body;
    this.requestId = requestId;
  }
}

export function isZeroTranscribableChunksError(error) {
  if (!(error instanceof Error)) {
    return false;
  }

  if (error.message.includes("session-zero-transcribable-chunks")) {
    return true;
  }

  const cause = error.cause;
  return isRecord(cause) && cause.stage === "session-zero-transcribable-chunks";
}
