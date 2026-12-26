import { Effect } from "effect";
import {
  flushSessionWaiters,
  getSessionMediaDurationMs,
  maybeMarkSessionFinished,
} from "./session-state.mjs";
import { logStage, withWaitWarning } from "./stage-log.mjs";
import { MIN_MERGEABLE_CHUNK_DURATION_MS } from "./worker-config.mjs";
import { refreshSegmentEntries } from "./session-segments.mjs";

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

/**
 * A chunk takes the whole segment that its end falls into. When that was the
 * last segment, the rest of the source is already in the chunk before.
 */
function isRestInLastChunk(session) {
  const { currentChunkStartMs, segmentEntries } = session;
  return (
    currentChunkStartMs > 0 &&
    segmentEntries.length > 0 &&
    segmentEntries.filter(({ endMs }) => endMs >= currentChunkStartMs).length <=
      1
  );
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
      if (isRestInLastChunk(session)) {
        session.currentChunkStartMs = finalBoundaryMs;
      }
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

/** Takes the duration from the segment list of a source that has ended. */
export function hydrateSessionDurationFromSegmentList(session) {
  return Effect.gen(function* () {
    const startedAt = Date.now();
    while (true) {
      yield* refreshSegmentEntries(session);
      if (
        session.segmentEntries.length > 0 ||
        Date.now() - startedAt >= SESSION_SEGMENT_LIST_FINALIZATION_TIMEOUT_MS
      ) {
        break;
      }

      yield* Effect.sleep(SESSION_SEGMENT_LIST_FINALIZATION_POLL_MS);
    }

    const finalSegmentEndMs = session.segmentEntries.at(-1)?.endMs;
    if (finalSegmentEndMs === undefined) {
      logStage(
        session.requestId,
        "No session segment entries were available after producer finalization wait",
        {
          sessionId: session.sessionId,
          waitDurationMs: Date.now() - startedAt,
          segmentListPath: session.segmentListPath,
        },
      );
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
    logStage(session.requestId, "Hydrated finished session duration", {
      sessionId: session.sessionId,
      finalSegmentEndMs,
      segmentCount: session.segmentEntries.length,
      waitDurationMs: Date.now() - startedAt,
    });
  });
}

/** Waits until the queue has a chunk or the session ends without one. */
function waitForQueuedChunk(session) {
  return Effect.callback((resume) => {
    const waiter = {
      resolve: (chunk) => resume(Effect.succeed(chunk)),
      reject: (error) => resume(Effect.fail(error)),
    };
    session.waiters.push(waiter);
    // A waiter that left must not take a chunk.
    return Effect.sync(() => {
      session.waiters = session.waiters.filter((entry) => entry !== waiter);
    });
  });
}

export function getNextSessionChunk(session) {
  return Effect.gen(function* () {
    if (session.error) {
      return yield* Effect.fail(session.error);
    }

    if (session.chunkQueue.length > 0) {
      const nextChunk = session.chunkQueue.shift();
      maybeMarkSessionFinished(session);
      return nextChunk;
    }

    if (session.isFinished || session.isClosed) {
      return null;
    }

    return yield* withWaitWarning(waitForQueuedChunk(session), {
      requestId: session.requestId,
      message: "Still waiting for next session chunk",
      details: {
        sessionId: session.sessionId,
        queueDepth: session.chunkQueue.length,
        availableUntilMs: session.availableUntilMs,
        producerFinished: session.producerFinished,
      },
    });
  });
}
