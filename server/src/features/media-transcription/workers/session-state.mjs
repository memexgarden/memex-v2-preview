import { Effect, Exit, Fiber, Scope } from "effect";
import { getSessionMediaUrlHost } from "./server-helpers.mjs";
import { getReadySegmentCount } from "./session-segments.mjs";
import {
  normalizeErrorBodySnippet,
  serializeErrorDetails,
} from "./worker-errors.mjs";
import { logStage } from "./stage-log.mjs";

export const sessions = new Map();

/** Waits for work of a session. The close of the session ends the work. */
export function waitForSessionWork(fiber) {
  return Effect.gen(function* () {
    const exit = yield* Fiber.await(fiber);
    return Exit.hasInterrupts(exit)
      ? yield* Effect.fail(new Error("Audio session is closed"))
      : yield* exit;
  });
}

/** Runs work that ends with its caller and also when the session closes. */
export function runInSession(session, work) {
  return Effect.acquireUseRelease(
    Effect.forkIn(work, session.scope),
    waitForSessionWork,
    Fiber.interrupt,
  );
}

export function buildZeroOutputSessionDiagnostics({
  chunkTranscriptions,
  hasAnyChunk,
  maxChunkEndMs,
  session,
}) {
  return {
    availableUntilMs: session.availableUntilMs,
    chunkQueueDepth: session.chunkQueue.length,
    chunkTranscriptionsCount: chunkTranscriptions.size,
    currentChunkStartMs: session.currentChunkStartMs,
    hasAnyChunk,
    maxChunkEndMs,
    mediaDurationMs: session.mediaDurationMs,
    mediaUrlHost: getSessionMediaUrlHost(session),
    nextChunkIndex: session.nextChunkIndex,
    nextSegmentCursor: session.nextSegmentCursor,
    producerFinished: session.producerFinished,
    profileContentType: session.profile.contentType,
    profileMode: session.profile.mode,
    readySegmentCount: getReadySegmentCount(session),
    sessionId: session.sessionId,
    silenceBoundaryCount: session.silenceBoundariesMs.length,
    sourceType: session.sourceType,
    stderrSnippet:
      session.producerStderrSnippet?.trim().length > 0
        ? normalizeErrorBodySnippet(session.producerStderrSnippet)
        : null,
  };
}

export function flushSessionWaiters(session) {
  while (session.waiters.length > 0) {
    const waiter = session.waiters[0];

    if (session.error) {
      session.waiters.shift();
      waiter.reject(session.error);
      continue;
    }

    if (session.chunkQueue.length > 0) {
      const nextChunk = session.chunkQueue.shift();
      session.waiters.shift();
      maybeMarkSessionFinished(session);
      waiter.resolve(nextChunk);
      continue;
    }

    if (session.isFinished || session.isClosed) {
      session.waiters.shift();
      waiter.resolve(null);
      continue;
    }

    break;
  }
}

export function getSessionMediaDurationMs(session) {
  return Math.max(
    session.mediaDurationMs ?? 0,
    session.availableUntilMs,
    session.currentChunkStartMs,
  );
}

export function maybeMarkSessionFinished(session) {
  if (
    session.producerFinished &&
    session.currentChunkStartMs >= getSessionMediaDurationMs(session) &&
    session.chunkQueue.length === 0
  ) {
    session.isFinished = true;
    flushSessionWaiters(session);
  }
}

/** Puts a chunk back that was taken but not built. */
export function returnChunk(session, chunk) {
  if (session.isClosed || chunk.isBuilt) {
    return;
  }
  session.chunkQueue.unshift(chunk);
  session.isFinished = false;
}

export function handleSessionError(session, error) {
  if (session.error || session.isClosed) {
    return;
  }

  session.error =
    error instanceof Error ? error : new Error(String(error ?? "Unknown"));
  logStage(session.requestId, "Session producer failed", {
    message: session.error.message,
    errorDetails: serializeErrorDetails(session.error),
    stderrSnippet:
      session.producerStderrSnippet?.trim().length > 0
        ? normalizeErrorBodySnippet(session.producerStderrSnippet)
        : null,
  });
  flushSessionWaiters(session);
}

export function getSession(sessionId) {
  return sessions.get(sessionId) ?? null;
}

/**
 * Ends the work of a session, then its ffmpeg process, then removes its files.
 * Each caller waits for the same end.
 */
export const closeSession = (session) => Effect.uninterruptible(session.close);

export function makeSessionClose(session) {
  return Effect.cached(
    Effect.suspend(() => {
      logStage(session.requestId, "Closing audio session", {
        sessionId: session.sessionId,
      });
      session.isClosed = true;
      session.isFinished = true;
      sessions.delete(session.sessionId);
      flushSessionWaiters(session);
      return Scope.close(session.scope, Exit.void);
    }),
  );
}
