import { MIN_MERGEABLE_CHUNK_DURATION_MS } from "./worker-config.mjs";
import { estimateBytesForRange } from "./chunk-strategy.mjs";

const DEFAULT_HLS_ENABLE_SILENCE_ANALYSIS_MAX_DURATION_MS = 4 * 60 * 60 * 1000;
const HLS_ENABLE_SILENCE_ANALYSIS_MAX_DURATION_MS = Number.parseInt(
  process.env.HLS_ENABLE_SILENCE_ANALYSIS_MAX_DURATION_MS ??
    String(DEFAULT_HLS_ENABLE_SILENCE_ANALYSIS_MAX_DURATION_MS),
  10,
);

function getBudgetLimitedChunkDurationMs(params) {
  if (
    !Number.isFinite(params.effectiveUploadBudgetBytes) ||
    params.effectiveUploadBudgetBytes <= 0 ||
    !Number.isFinite(params.bitrateBitsPerSecond) ||
    params.bitrateBitsPerSecond <= 0
  ) {
    return params.targetChunkDurationMs;
  }

  const budgetLimitedDurationMs = Math.floor(
    (params.effectiveUploadBudgetBytes * 8 * 1000) /
      params.bitrateBitsPerSecond,
  );
  return Math.max(MIN_MERGEABLE_CHUNK_DURATION_MS, budgetLimitedDurationMs);
}

export function chooseTargetChunkDurationMs(params) {
  const baseTargetChunkDurationMs =
    params.mediaDurationMs <= params.longFormDurationThresholdMs
      ? params.shortTargetChunkDurationMs
      : params.longTargetChunkDurationMs;
  const budgetLimitedChunkDurationMs = getBudgetLimitedChunkDurationMs({
    bitrateBitsPerSecond: params.bitrateBitsPerSecond,
    effectiveUploadBudgetBytes: params.effectiveUploadBudgetBytes,
    targetChunkDurationMs: baseTargetChunkDurationMs,
  });

  return Math.max(
    MIN_MERGEABLE_CHUNK_DURATION_MS,
    Math.min(baseTargetChunkDurationMs, budgetLimitedChunkDurationMs),
  );
}

export function shouldAttemptSinglePassHlsTranscription(params) {
  return (
    params.forceChunking !== true &&
    params.mediaDurationMs <= params.longFormDurationThresholdMs &&
    params.estimatedFullAudioBytes != null &&
    params.estimatedFullAudioBytes <= params.effectiveUploadBudgetBytes
  );
}

export function shouldRunHlsSilenceAnalysis(mediaDurationMs) {
  return mediaDurationMs <= HLS_ENABLE_SILENCE_ANALYSIS_MAX_DURATION_MS;
}

function findClosestSilenceBoundaryMs(params) {
  const candidateBoundaries = params.silenceBoundariesMs.filter(
    (boundaryMs) =>
      boundaryMs > params.startMs &&
      boundaryMs >= params.minBoundaryMs &&
      boundaryMs <= params.maxBoundaryMs &&
      (params.effectiveUploadBudgetBytes == null ||
        params.bitrateBitsPerSecond == null ||
        estimateBytesForRange(
          { startMs: params.startMs, endMs: boundaryMs },
          params.bitrateBitsPerSecond,
        ) <= params.effectiveUploadBudgetBytes),
  );

  if (candidateBoundaries.length === 0) {
    return null;
  }

  return candidateBoundaries.reduce((closestBoundaryMs, boundaryMs) => {
    if (closestBoundaryMs == null) {
      return boundaryMs;
    }

    return Math.abs(boundaryMs - params.targetBoundaryMs) <
      Math.abs(closestBoundaryMs - params.targetBoundaryMs)
      ? boundaryMs
      : closestBoundaryMs;
  }, null);
}

function findHardBoundaryMs(params) {
  const candidateBoundaryMs = params.segmentBoundaryMs.filter(
    (boundaryMs) =>
      boundaryMs > params.startMs &&
      boundaryMs >= params.minBoundaryMs &&
      boundaryMs <= params.maxBoundaryMs,
  );

  if (candidateBoundaryMs.length === 0) {
    return null;
  }

  return (
    candidateBoundaryMs.find(
      (boundaryMs) => boundaryMs >= params.targetBoundaryMs,
    ) ?? candidateBoundaryMs[candidateBoundaryMs.length - 1]
  );
}

function mergeSmallTailHlsChunk(params) {
  if (params.chunks.length < 2) {
    return {
      chunks: params.chunks,
      mergedTail: false,
    };
  }

  const lastChunk = params.chunks[params.chunks.length - 1];
  const tailDurationMs = lastChunk.endMs - lastChunk.startMs;
  if (tailDurationMs >= params.tailMergeMinDurationMs) {
    return {
      chunks: params.chunks,
      mergedTail: false,
    };
  }

  const previousChunk = params.chunks[params.chunks.length - 2];
  const mergedRange = {
    startMs: previousChunk.startMs,
    endMs: lastChunk.endMs,
  };
  const mergedEstimatedBytes = estimateBytesForRange(
    mergedRange,
    params.bitrateBitsPerSecond,
  );
  if (
    mergedEstimatedBytes != null &&
    mergedEstimatedBytes > params.effectiveUploadBudgetBytes
  ) {
    return {
      chunks: params.chunks,
      mergedTail: false,
    };
  }

  const mergedChunks = [
    ...params.chunks.slice(0, -2),
    {
      ...previousChunk,
      endMs: lastChunk.endMs,
      cutReason: "tail-merge",
      estimatedBytes: mergedEstimatedBytes,
      targetBoundaryMs: lastChunk.targetBoundaryMs,
    },
  ].map((chunk, chunkIndex) => ({
    ...chunk,
    chunkIndex,
  }));

  return {
    chunks: mergedChunks,
    mergedTail: true,
    mergedTailDetails: {
      mergedEstimatedBytes,
      originalTailDurationMs: tailDurationMs,
    },
  };
}

export function buildHlsChunkPlans(params) {
  const segmentBoundaryMs = params.segmentEntries.map(
    (segment) => segment.endMs,
  );
  const targetChunkDurationMs = chooseTargetChunkDurationMs({
    mediaDurationMs: params.mediaDurationMs,
    shortTargetChunkDurationMs: params.chunkStrategy.shortTargetChunkDurationMs,
    longTargetChunkDurationMs: params.chunkStrategy.longTargetChunkDurationMs,
    longFormDurationThresholdMs:
      params.chunkStrategy.longFormDurationThresholdMs,
    effectiveUploadBudgetBytes: params.chunkStrategy.effectiveUploadBudgetBytes,
    bitrateBitsPerSecond: params.bitrateBitsPerSecond,
  });
  const maxChunkDurationMs = Math.max(
    targetChunkDurationMs,
    Math.min(
      getBudgetLimitedChunkDurationMs({
        bitrateBitsPerSecond: params.bitrateBitsPerSecond,
        effectiveUploadBudgetBytes:
          params.chunkStrategy.effectiveUploadBudgetBytes,
        targetChunkDurationMs: params.chunkStrategy.maxChunkDurationMs,
      }),
      targetChunkDurationMs + params.chunkStrategy.silenceSearchWindowAfterMs,
    ),
  );
  const minChunkDurationMs = Math.max(
    MIN_MERGEABLE_CHUNK_DURATION_MS,
    Math.min(
      targetChunkDurationMs,
      targetChunkDurationMs - params.chunkStrategy.silenceSearchWindowBeforeMs,
    ),
  );

  const chunks = [];
  let chunkStartMs = 0;

  while (chunkStartMs < params.mediaDurationMs) {
    const targetBoundaryMs = Math.min(
      params.mediaDurationMs,
      chunkStartMs + targetChunkDurationMs,
    );
    const maxBoundaryMs = Math.min(
      params.mediaDurationMs,
      chunkStartMs + maxChunkDurationMs,
    );
    const minBoundaryMs = Math.min(
      targetBoundaryMs,
      chunkStartMs + minChunkDurationMs,
    );
    const silenceBoundaryMs =
      targetBoundaryMs >= params.mediaDurationMs
        ? null
        : findClosestSilenceBoundaryMs({
            bitrateBitsPerSecond: params.bitrateBitsPerSecond,
            effectiveUploadBudgetBytes:
              params.chunkStrategy.effectiveUploadBudgetBytes,
            maxBoundaryMs,
            minBoundaryMs,
            silenceBoundariesMs: params.silenceBoundariesMs,
            startMs: chunkStartMs,
            targetBoundaryMs,
          });

    const selectedBoundaryMs =
      targetBoundaryMs >= params.mediaDurationMs
        ? params.mediaDurationMs
        : (silenceBoundaryMs ??
          findHardBoundaryMs({
            maxBoundaryMs,
            minBoundaryMs,
            segmentBoundaryMs,
            startMs: chunkStartMs,
            targetBoundaryMs,
          }) ??
          params.mediaDurationMs);

    if (selectedBoundaryMs <= chunkStartMs) {
      throw new Error("HLS chunk planning failed to advance the chunk cursor");
    }

    chunks.push({
      chunkIndex: chunks.length,
      startMs: chunkStartMs,
      endMs: selectedBoundaryMs,
      cutReason:
        targetBoundaryMs >= params.mediaDurationMs
          ? "final-tail"
          : silenceBoundaryMs != null
            ? "silence"
            : "hard-target",
      estimatedBytes: estimateBytesForRange(
        { startMs: chunkStartMs, endMs: selectedBoundaryMs },
        params.bitrateBitsPerSecond,
      ),
      targetBoundaryMs,
    });
    chunkStartMs = selectedBoundaryMs;
  }

  const mergedTailResult = mergeSmallTailHlsChunk({
    bitrateBitsPerSecond: params.bitrateBitsPerSecond,
    chunks,
    effectiveUploadBudgetBytes: params.chunkStrategy.effectiveUploadBudgetBytes,
    tailMergeMinDurationMs: params.chunkStrategy.tailMergeMinDurationMs,
  });

  return {
    chunks: mergedTailResult.chunks,
    mergedTail: mergedTailResult.mergedTail,
    mergedTailDetails: mergedTailResult.mergedTailDetails,
    targetChunkDurationMs,
    maxChunkDurationMs,
    minChunkDurationMs,
  };
}
