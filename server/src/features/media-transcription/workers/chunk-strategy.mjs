import {
  DEFAULT_HLS_LONG_FORM_DURATION_THRESHOLD_MS,
  MIN_MERGEABLE_CHUNK_DURATION_MS,
} from "./worker-config.mjs";
import { isRecord } from "./request-values.mjs";

// Provider uploads are normalized to 16 kHz mono PCM, so keep the default
// chunk window below the 22 MiB Groq upload budget.
const DEFAULT_MAX_CHUNK_DURATION_MS = 11 * 60 * 1000;
const DEFAULT_MIN_SILENCE_SPLIT_CHUNK_MS = 9 * 60 * 1000;
const DEFAULT_TARGET_CHUNK_DURATION_MS = 10 * 60 * 1000;
const DEFAULT_SILENCE_WINDOW_BEFORE_MS = 60 * 1000;
const DEFAULT_SILENCE_WINDOW_AFTER_MS = 60 * 1000;
const DEFAULT_HLS_EFFECTIVE_UPLOAD_BUDGET_BYTES = 22 * 1024 * 1024;
const DEFAULT_HLS_SHORT_TARGET_CHUNK_DURATION_MS = 10 * 60 * 1000;
const DEFAULT_HLS_LONG_TARGET_CHUNK_DURATION_MS = 10 * 60 * 1000;
const DEFAULT_HLS_TAIL_MERGE_MIN_DURATION_MS = 2 * 60 * 1000;
const HLS_LONG_TARGET_CHUNK_DURATION_MS = Number.parseInt(
  process.env.HLS_LONG_TARGET_CHUNK_DURATION_MS ??
    String(DEFAULT_HLS_LONG_TARGET_CHUNK_DURATION_MS),
  10,
);

function estimateBytesForDurationMs(durationMs, bitrateBitsPerSecond) {
  if (
    !Number.isFinite(durationMs) ||
    durationMs <= 0 ||
    !Number.isFinite(bitrateBitsPerSecond) ||
    bitrateBitsPerSecond <= 0
  ) {
    return null;
  }

  return Math.round((durationMs / 1000) * (bitrateBitsPerSecond / 8));
}

export function estimateBytesForRange(range, bitrateBitsPerSecond) {
  return estimateBytesForDurationMs(
    range.endMs - range.startMs,
    bitrateBitsPerSecond,
  );
}

export function normalizeChunkStrategy(rawStrategy) {
  const maxChunkDurationMs = Number.parseInt(
    String(rawStrategy?.maxChunkDurationMs ?? ""),
    10,
  );
  const minSilenceSplitChunkMs = Number.parseInt(
    String(rawStrategy?.minSilenceSplitChunkMs ?? ""),
    10,
  );
  const strategy =
    typeof rawStrategy?.strategy === "string" &&
    rawStrategy.strategy.trim().length > 0
      ? rawStrategy.strategy.trim()
      : "chunked-default";
  const targetChunkBytes = Number.parseInt(
    String(rawStrategy?.targetChunkBytes ?? ""),
    10,
  );
  const targetChunkDurationMs = Number.parseInt(
    String(rawStrategy?.targetChunkDurationMs ?? ""),
    10,
  );
  const silenceSearchWindowBeforeMs = Number.parseInt(
    String(rawStrategy?.silenceSearchWindowBeforeMs ?? ""),
    10,
  );
  const silenceSearchWindowAfterMs = Number.parseInt(
    String(rawStrategy?.silenceSearchWindowAfterMs ?? ""),
    10,
  );
  const effectiveUploadBudgetBytes = Number.parseInt(
    String(rawStrategy?.effectiveUploadBudgetBytes ?? ""),
    10,
  );
  const shortTargetChunkDurationMs = Number.parseInt(
    String(rawStrategy?.shortTargetChunkDurationMs ?? ""),
    10,
  );
  const longTargetChunkDurationMs = Number.parseInt(
    String(rawStrategy?.longTargetChunkDurationMs ?? ""),
    10,
  );
  const longFormDurationThresholdMs = Number.parseInt(
    String(rawStrategy?.longFormDurationThresholdMs ?? ""),
    10,
  );
  const tailMergeMinDurationMs = Number.parseInt(
    String(rawStrategy?.tailMergeMinDurationMs ?? ""),
    10,
  );
  const providerFetchTimeoutMs = Number.parseInt(
    String(rawStrategy?.providerFetchTimeoutMs ?? ""),
    10,
  );
  const maxTranscriptionAttempts = Number.parseInt(
    String(rawStrategy?.maxTranscriptionAttempts ?? ""),
    10,
  );
  const estimatedInputBitrateBitsPerSecond = Number.parseInt(
    String(rawStrategy?.estimatedInputBitrateBitsPerSecond ?? ""),
    10,
  );
  const forceChunking = rawStrategy?.forceChunking === true;

  return {
    estimatedInputBitrateBitsPerSecond:
      Number.isFinite(estimatedInputBitrateBitsPerSecond) &&
      estimatedInputBitrateBitsPerSecond > 0
        ? estimatedInputBitrateBitsPerSecond
        : null,
    maxChunkDurationMs:
      Number.isFinite(maxChunkDurationMs) && maxChunkDurationMs > 0
        ? Math.max(MIN_MERGEABLE_CHUNK_DURATION_MS, maxChunkDurationMs)
        : DEFAULT_MAX_CHUNK_DURATION_MS,
    minSilenceSplitChunkMs:
      Number.isFinite(minSilenceSplitChunkMs) && minSilenceSplitChunkMs > 0
        ? Math.max(MIN_MERGEABLE_CHUNK_DURATION_MS, minSilenceSplitChunkMs)
        : DEFAULT_MIN_SILENCE_SPLIT_CHUNK_MS,
    maxTranscriptionAttempts:
      Number.isFinite(maxTranscriptionAttempts) && maxTranscriptionAttempts > 0
        ? maxTranscriptionAttempts
        : null,
    effectiveUploadBudgetBytes:
      Number.isFinite(effectiveUploadBudgetBytes) &&
      effectiveUploadBudgetBytes > 0
        ? effectiveUploadBudgetBytes
        : DEFAULT_HLS_EFFECTIVE_UPLOAD_BUDGET_BYTES,
    forceChunking,
    longFormDurationThresholdMs:
      Number.isFinite(longFormDurationThresholdMs) &&
      longFormDurationThresholdMs > 0
        ? longFormDurationThresholdMs
        : DEFAULT_HLS_LONG_FORM_DURATION_THRESHOLD_MS,
    longTargetChunkDurationMs:
      Number.isFinite(longTargetChunkDurationMs) &&
      longTargetChunkDurationMs > 0
        ? longTargetChunkDurationMs
        : HLS_LONG_TARGET_CHUNK_DURATION_MS,
    strategy,
    shortTargetChunkDurationMs:
      Number.isFinite(shortTargetChunkDurationMs) &&
      shortTargetChunkDurationMs > 0
        ? shortTargetChunkDurationMs
        : DEFAULT_HLS_SHORT_TARGET_CHUNK_DURATION_MS,
    silenceSearchWindowAfterMs:
      Number.isFinite(silenceSearchWindowAfterMs) &&
      silenceSearchWindowAfterMs >= 0
        ? silenceSearchWindowAfterMs
        : DEFAULT_SILENCE_WINDOW_AFTER_MS,
    silenceSearchWindowBeforeMs:
      Number.isFinite(silenceSearchWindowBeforeMs) &&
      silenceSearchWindowBeforeMs >= 0
        ? silenceSearchWindowBeforeMs
        : DEFAULT_SILENCE_WINDOW_BEFORE_MS,
    targetChunkBytes:
      Number.isFinite(targetChunkBytes) && targetChunkBytes > 0
        ? targetChunkBytes
        : null,
    targetChunkDurationMs:
      Number.isFinite(targetChunkDurationMs) && targetChunkDurationMs > 0
        ? Math.max(MIN_MERGEABLE_CHUNK_DURATION_MS, targetChunkDurationMs)
        : DEFAULT_TARGET_CHUNK_DURATION_MS,
    providerFetchTimeoutMs:
      Number.isFinite(providerFetchTimeoutMs) && providerFetchTimeoutMs > 0
        ? providerFetchTimeoutMs
        : null,
    tailMergeMinDurationMs:
      Number.isFinite(tailMergeMinDurationMs) && tailMergeMinDurationMs > 0
        ? tailMergeMinDurationMs
        : DEFAULT_HLS_TAIL_MERGE_MIN_DURATION_MS,
  };
}

export function getRequestChunkStrategy(payload) {
  const rawStrategy = isRecord(payload?.chunkStrategy)
    ? payload.chunkStrategy
    : null;
  const chunkDurationSeconds = Number(payload?.chunkDurationSeconds);
  if (!Number.isFinite(chunkDurationSeconds) || chunkDurationSeconds <= 0) {
    return rawStrategy;
  }

  const chunkDurationMs = Math.max(
    MIN_MERGEABLE_CHUNK_DURATION_MS,
    Math.round(chunkDurationSeconds * 1000),
  );
  return {
    ...rawStrategy,
    longTargetChunkDurationMs: chunkDurationMs,
    maxChunkDurationMs: Math.max(
      chunkDurationMs + 60_000,
      rawStrategy?.maxChunkDurationMs ?? 0,
    ),
    minSilenceSplitChunkMs: Math.max(
      MIN_MERGEABLE_CHUNK_DURATION_MS,
      chunkDurationMs - 60_000,
    ),
    shortTargetChunkDurationMs: chunkDurationMs,
    targetChunkDurationMs: chunkDurationMs,
  };
}
