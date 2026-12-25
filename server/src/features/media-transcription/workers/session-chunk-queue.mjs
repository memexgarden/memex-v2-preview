import { Effect } from "effect";
import { runBoundaryEffect } from "./boundary-effect.mjs";
import {
  flushSessionWaiters,
  getSessionMediaDurationMs,
  maybeMarkSessionFinished,
  runSessionStep,
} from "./session-state.mjs";
import { logStage, withWaitWarning } from "./stage-log.mjs";
import { MIN_MERGEABLE_CHUNK_DURATION_MS } from "./worker-config.mjs";
import { refreshSegmentEntries } from "./session-segments.mjs";
import { attempt } from "./worker-effects.mjs";
import { serializeErrorDetails } from "./worker-errors.mjs";

const SESSION_SEGMENT_LIST_FINALIZATION_TIMEOUT_MS = 1000;
const SESSION_SEGMENT_LIST_FINALIZATION_POLL_MS = 25;

export function addUniqueSilenceBoundary(session, boundaryMs) {
  if (!Number.isFinite(boundaryMs) || boundaryMs <= 0) {
    return;
  }

  if (session.silenceBoundariesMs.includes(boundaryMs)) {
    return;
  }

  session.silenceBoundariesMs.push(boundaryMs);
  session.silenceBoundariesMs.sort((left, right) => left - right);
}

function estimateChunkBytes(session, startMs, endMs) {
  if (
    !session.chunkStrategy.estimatedInputBitrateBitsPerSecond ||
    endMs <= startMs
  ) {
    return null;
  }

  return Math.round(
    ((endMs - startMs) / 1000) *
      (session.chunkStrategy.estimatedInputBitrateBitsPerSecond / 8),
  );
}

function queueReadyChunk(
  session,
  endMs,
  reason = "unknown",
  targetBoundaryMs = null,
) {
  if (endMs <= session.currentChunkStartMs) {
    return;
  }

  const estimatedBytes = estimateChunkBytes(
    session,
    session.currentChunkStartMs,
    endMs,
  );
  const chunk = {
    chunkIndex: session.nextChunkIndex,
    startMs: session.currentChunkStartMs,
    endMs,
    isFinalChunk:
      session.producerFinished && endMs >= getSessionMediaDurationMs(session),
    createdAt: Date.now(),
    estimatedBytes,
  };

  session.nextChunkIndex += 1;
  session.currentChunkStartMs = endMs;
  session.silenceBoundariesMs = session.silenceBoundariesMs.filter(
    (boundaryMs) => boundaryMs > endMs,
  );
  session.chunkQueue.push(chunk);

  logStage(session.requestId, "Queued session chunk", {
    chunkIndex: chunk.chunkIndex,
    startMs: chunk.startMs,
    endMs: chunk.endMs,
    durationMs: chunk.endMs - chunk.startMs,
    cutReason: reason,
    estimatedBytes,
    isFinalChunk: chunk.isFinalChunk,
    maxChunkDurationMs: session.chunkStrategy.maxChunkDurationMs,
    providerFetchTimeoutMs: session.chunkStrategy.providerFetchTimeoutMs,
    queueDepth: session.chunkQueue.length,
    targetBoundaryMs,
    targetChunkDurationMs: session.chunkStrategy.targetChunkDurationMs,
    availableUntilMs: session.availableUntilMs,
  });

  flushSessionWaiters(session);
  maybeMarkSessionFinished(session);
}

export function maybeQueueChunks(session) {
  if (session.isClosed || session.error) {
    return;
  }

  while (true) {
    const maxChunkEndMs =
      session.currentChunkStartMs + session.chunkStrategy.maxChunkDurationMs;
    const minSilenceBoundaryMs =
      session.currentChunkStartMs +
      session.chunkStrategy.minSilenceSplitChunkMs;
    const targetChunkDurationMs = session.chunkStrategy.targetChunkDurationMs;
    const targetBoundaryMs =
      targetChunkDurationMs == null
        ? null
        : session.currentChunkStartMs + targetChunkDurationMs;
    // Choose a detected pause near the target chunk duration, within the
    // minimum and maximum chunk boundaries.

    const searchWindowStartMs =
      targetBoundaryMs == null
        ? minSilenceBoundaryMs
        : Math.max(
            minSilenceBoundaryMs,
            targetBoundaryMs -
              (session.chunkStrategy.silenceSearchWindowBeforeMs ?? 0),
          );
    const searchWindowEndMs =
      targetBoundaryMs == null
        ? maxChunkEndMs
        : Math.min(
            maxChunkEndMs,
            targetBoundaryMs +
              (session.chunkStrategy.silenceSearchWindowAfterMs ?? 0),
          );
    const candidateSilenceBoundaries = session.silenceBoundariesMs.filter(
      (boundaryMs) =>
        boundaryMs >= searchWindowStartMs &&
        boundaryMs > session.currentChunkStartMs &&
        boundaryMs <= searchWindowEndMs &&
        boundaryMs <= session.availableUntilMs,
    );
    const silenceBoundaryMs =
      candidateSilenceBoundaries.length === 0
        ? null
        : targetBoundaryMs == null
          ? candidateSilenceBoundaries[0]
          : candidateSilenceBoundaries.reduce(
              (bestBoundary, boundaryMs) =>
                bestBoundary == null ||
                Math.abs(boundaryMs - targetBoundaryMs) <
                  Math.abs(bestBoundary - targetBoundaryMs)
                  ? boundaryMs
                  : bestBoundary,
              null,
            );

    let selectedBoundaryMs = null;
    let cutReason = "unknown";
    if (silenceBoundaryMs != null) {
      selectedBoundaryMs = silenceBoundaryMs;
      cutReason = "silence";
    } else if (
      targetBoundaryMs != null &&
      session.availableUntilMs >= searchWindowEndMs &&
      session.availableUntilMs >= targetBoundaryMs
    ) {
      selectedBoundaryMs = targetBoundaryMs;
      cutReason = "hard-target";
    } else if (session.availableUntilMs >= maxChunkEndMs) {
      selectedBoundaryMs = maxChunkEndMs;
      cutReason = "max-duration";
    } else if (session.producerFinished) {
      const finalBoundaryMs = getSessionMediaDurationMs(session);
      if (finalBoundaryMs > session.currentChunkStartMs) {
        selectedBoundaryMs = finalBoundaryMs;
        cutReason = "final-tail";
      }
    }

    if (selectedBoundaryMs == null) {
      break;
    }

    const isFinalBoundary =
      session.producerFinished &&
      selectedBoundaryMs >= getSessionMediaDurationMs(session);
    if (
      silenceBoundaryMs != null &&
      session.producerFinished &&
      getSessionMediaDurationMs(session) - silenceBoundaryMs <
        MIN_MERGEABLE_CHUNK_DURATION_MS
    ) {
      selectedBoundaryMs = getSessionMediaDurationMs(session);
    }

    if (
      !isFinalBoundary &&
      selectedBoundaryMs - session.currentChunkStartMs <
        MIN_MERGEABLE_CHUNK_DURATION_MS
    ) {
      break;
    }

    queueReadyChunk(
      session,
      selectedBoundaryMs,
      cutReason,
      targetBoundaryMs ?? maxChunkEndMs,
    );
  }

  maybeMarkSessionFinished(session);
}

export async function hydrateSessionDurationFromSegmentList(
  session,
  { waitForEntries = false } = {},
) {
  const startedAt = Date.now();
  while (true) {
    await refreshSegmentEntries(session);
    if (
      session.segmentEntries.length > 0 ||
      !waitForEntries ||
      Date.now() - startedAt >= SESSION_SEGMENT_LIST_FINALIZATION_TIMEOUT_MS
    ) {
      break;
    }

    await runSessionStep(
      session,
      Effect.sleep(SESSION_SEGMENT_LIST_FINALIZATION_POLL_MS),
    );
  }

  if (session.segmentEntries.length === 0) {
    if (waitForEntries) {
      logStage(
        session.requestId,
        "No session segment entries were available after producer finalization wait",
        {
          sessionId: session.sessionId,
          waitDurationMs: Date.now() - startedAt,
          segmentListPath: session.segmentListPath,
        },
      );
    }
    return;
  }

  const finalSegmentEndMs =
    session.segmentEntries[session.segmentEntries.length - 1].endMs;
  if (!Number.isFinite(finalSegmentEndMs) || finalSegmentEndMs <= 0) {
    return;
  }

  session.availableUntilMs = Math.max(
    session.availableUntilMs,
    finalSegmentEndMs,
  );
  session.mediaDurationMs = Math.max(
    session.mediaDurationMs ?? 0,
    finalSegmentEndMs,
  );
  if (waitForEntries) {
    logStage(session.requestId, "Hydrated finished session duration", {
      sessionId: session.sessionId,
      finalSegmentEndMs,
      segmentCount: session.segmentEntries.length,
      waitDurationMs: Date.now() - startedAt,
    });
  }
}

export async function getNextSessionChunk(session) {
  const startedAt = Date.now();
  logStage(session.requestId, "Waiting for next session chunk", {
    sessionId: session.sessionId,
    queueDepth: session.chunkQueue.length,
    isFinished: session.isFinished,
    isClosed: session.isClosed,
  });

  if (session.error) {
    throw session.error;
  }

  if (session.chunkQueue.length > 0) {
    const nextChunk = session.chunkQueue.shift();
    maybeMarkSessionFinished(session);
    logStage(session.requestId, "Resolved next session chunk immediately", {
      sessionId: session.sessionId,
      chunkIndex: nextChunk.chunkIndex,
      waitDurationMs: Date.now() - startedAt,
      queueDepth: session.chunkQueue.length,
    });
    return nextChunk;
  }

  if (session.isFinished || session.isClosed) {
    logStage(session.requestId, "No next session chunk available", {
      sessionId: session.sessionId,
      waitDurationMs: Date.now() - startedAt,
      isFinished: session.isFinished,
      isClosed: session.isClosed,
    });
    return null;
  }

  const waitForChunk = () =>
    new Promise((resolve, reject) => {
      session.waiters.push({
        resolve: (chunk) => {
          logStage(
            session.requestId,
            chunk
              ? "Resolved next session chunk after wait"
              : "Resolved next session chunk wait with no chunk",
            {
              sessionId: session.sessionId,
              chunkIndex: chunk?.chunkIndex ?? null,
              waitDurationMs: Date.now() - startedAt,
              queueDepth: session.chunkQueue.length,
            },
          );
          resolve(chunk);
        },
        reject: (error) => {
          logStage(session.requestId, "Next session chunk wait failed", {
            sessionId: session.sessionId,
            waitDurationMs: Date.now() - startedAt,
            message: error instanceof Error ? error.message : String(error),
            errorDetails: serializeErrorDetails(error),
          });
          reject(error);
        },
      });
    });

  // Without the signal of the session: its end answers all waiters itself.
  return runBoundaryEffect(
    withWaitWarning(attempt(waitForChunk), {
      requestId: session.requestId,
      message: "Still waiting for next session chunk",
      details: {
        sessionId: session.sessionId,
        queueDepth: session.chunkQueue.length,
        availableUntilMs: session.availableUntilMs,
        producerFinished: session.producerFinished,
      },
    }),
  );
}
