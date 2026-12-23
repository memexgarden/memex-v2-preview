import {
  parsePositiveIntegerHeader,
  parsePositiveNumber,
} from "./request-values.mjs";
import {
  GROQ_DEFAULT_MAX_ATTEMPTS,
  GROQ_DEFAULT_MAX_CONCURRENCY,
  GROQ_DEFAULT_MIN_CONCURRENCY,
  XAI_FILE_STT_DEFAULT_CHUNK_CONCURRENCY,
  XAI_FILE_STT_DEFAULT_MIN_SPEAKER_RATIO,
  XAI_FILE_STT_DEFAULT_MIN_SPEAKER_SECONDS,
  XAI_FILE_STT_DEFAULT_RECONCILIATION_THRESHOLD,
  XAI_FILE_STT_DEFAULT_SAMPLE_SECONDS,
} from "./worker-config.mjs";

export function parseGroqLimits(request) {
  const maxConcurrency = parsePositiveIntegerHeader(
    request.headers["x-groq-max-concurrency"],
    GROQ_DEFAULT_MAX_CONCURRENCY,
  );
  return {
    maxAttempts: parsePositiveIntegerHeader(
      request.headers["x-groq-max-attempts"],
      GROQ_DEFAULT_MAX_ATTEMPTS,
    ),
    maxConcurrency,
    minConcurrency: Math.min(
      maxConcurrency,
      parsePositiveIntegerHeader(
        request.headers["x-groq-min-concurrency"],
        GROQ_DEFAULT_MIN_CONCURRENCY,
      ),
    ),
  };
}

export function parseAudioBitrateOption(payload) {
  return typeof payload?.audioBitrate === "string" &&
    payload.audioBitrate.trim().length > 0
    ? payload.audioBitrate.trim()
    : "64k";
}

export function parseLanguageOption(payload) {
  return typeof payload?.language === "string" ? payload.language.trim() : null;
}

export function parseSpeakerMatchOptions(payload) {
  return {
    audioBitrate: parseAudioBitrateOption(payload),
    chunkConcurrency: Math.round(
      parsePositiveNumber(
        payload?.chunkConcurrency,
        XAI_FILE_STT_DEFAULT_CHUNK_CONCURRENCY,
      ),
    ),
    language: parseLanguageOption(payload),
    reconciliationThreshold: parsePositiveNumber(
      payload?.reconciliationThreshold,
      XAI_FILE_STT_DEFAULT_RECONCILIATION_THRESHOLD,
    ),
    sampleSeconds: parsePositiveNumber(
      payload?.sampleSeconds,
      XAI_FILE_STT_DEFAULT_SAMPLE_SECONDS,
    ),
  };
}

export function parseChunkedXaiOptions(payload) {
  return {
    ...parseSpeakerMatchOptions(payload),
    chunkDurationSeconds: parsePositiveNumber(
      payload?.chunkDurationSeconds,
      undefined,
    ),
    minSpeakerRatio: parsePositiveNumber(
      payload?.minSpeakerRatio,
      XAI_FILE_STT_DEFAULT_MIN_SPEAKER_RATIO,
    ),
    minSpeakerSeconds: parsePositiveNumber(
      payload?.minSpeakerSeconds,
      XAI_FILE_STT_DEFAULT_MIN_SPEAKER_SECONDS,
    ),
  };
}
