import { runBoundaryEffect } from "./boundary-effect.mjs";
import { getSessionMediaUrlHost } from "./server-helpers.mjs";
import { getReadySegmentCount } from "./session-segments.mjs";
import {
  normalizeErrorBodySnippet,
  serializeErrorDetails,
} from "./worker-errors.mjs";
import { logStage } from "./stage-log.mjs";
import { removeDirectory } from "./worker-effects.mjs";

export const sessions = new Map();

/** Runs a step of a session, which ends when the session closes. */
export function runSessionStep(session, work) {
  return runBoundaryEffect(work, { signal: session.lifetime.signal });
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

export function closeSession(session, reason) {
  session.closed ??= releaseSession(session, reason);
  return session.closed;
}

async function releaseSession(session, reason) {
  logStage(session.requestId, "Closing audio session", {
    sessionId: session.sessionId,
    reason,
  });
  session.isClosed = true;
  session.isFinished = true;
  sessions.delete(session.sessionId);

  session.lifetime.abort();
  session.producer?.kill("SIGKILL");
  if (session.producerWatchdogInterval) {
    clearInterval(session.producerWatchdogInterval);
    session.producerWatchdogInterval = null;
  }

  flushSessionWaiters(session);

  try {
    // The process can still write its files, so it must end before the folder.
    await session.producerEnded;
    await runBoundaryEffect(removeDirectory(session.tempDir));
  } catch {
    // Best-effort cleanup only.
  }

  logStage(session.requestId, "Closed audio session", {
    sessionId: session.sessionId,
    reason,
  });
}
