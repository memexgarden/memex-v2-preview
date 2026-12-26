import { Deferred, Effect, Fiber } from "effect";
import { transcribeChunkBufferWithDeepInfraRetry } from "./deepinfra-transcription.mjs";
import { transcribeChunkBufferWithGroqRetry } from "./groq-transcription.mjs";
import { buildChunkBuffer } from "./session-chunk-audio.mjs";
import { getNextSessionChunk } from "./session-chunk-queue.mjs";
import {
  buildZeroOutputSessionDiagnostics,
  getSessionMediaDurationMs,
} from "./session-state.mjs";
import { logStage, runLoggedStep } from "./stage-log.mjs";
import { mergeWhisperResponses, offsetSegments } from "./whisper-responses.mjs";
import {
  DEEPINFRA_SPEECH_MODEL,
  GROQ_TRANSCRIPTION_FETCH_TIMEOUT_MS,
} from "./worker-config.mjs";
import { attempt } from "./worker-effects.mjs";
import { createStageError } from "./worker-errors.mjs";

const CONCURRENCY_REDUCE_STEP = 6;
const CONCURRENCY_RECOVERY_STEP = 2;
const SUCCESS_STREAK_FOR_RECOVERY = 6;

/** Fewer uploads at once after backpressure, and more again after successes. */
function createUploadConcurrency({ maxConcurrency, minConcurrency }) {
  let current = maxConcurrency;
  let successStreak = 0;
  return {
    current: () => current,
    onBackpressure() {
      current = Math.max(minConcurrency, current - CONCURRENCY_REDUCE_STEP);
      successStreak = 0;
    },
    onSuccess() {
      successStreak += 1;
      if (
        successStreak >= SUCCESS_STREAK_FOR_RECOVERY &&
        current < maxConcurrency
      ) {
        current = Math.min(maxConcurrency, current + CONCURRENCY_RECOVERY_STEP);
        successStreak = 0;
      }
    },
  };
}

// The uploads belong to the scope: the first failure, or a stop, ends the
// paid requests that no result needs any more.
function transcribeQueuedChunks({
  maxConcurrency,
  minConcurrency,
  nextChunk,
  onChunkTranscription,
  session,
  transcribeChunk,
}) {
  return Effect.gen(function* () {
    const concurrency = createUploadConcurrency({
      maxConcurrency,
      minConcurrency,
    });
    const { contentType } = session.profile;
    const chunkTranscriptions = new Map();
    const uploads = new Set();
    const failedUpload = yield* Deferred.make();
    let hasAnyChunk = false;
    let maxChunkEndMs = 0;

    const uploadChunk = (chunk, audioBuffer) =>
      Effect.gen(function* () {
        const transcription = yield* transcribeChunk({
          audioBuffer,
          chunkIndex: chunk.chunkIndex,
          contentType,
          fileName: `chunk-${chunk.chunkIndex}.${
            contentType.includes("mp4") ? "m4a" : "mp3"
          }`,
          onBackpressure: concurrency.onBackpressure,
        });
        const segments = offsetSegments(
          transcription.segments,
          chunk.startMs / 1000,
        );
        chunkTranscriptions.set(chunk.chunkIndex, {
          ...transcription,
          segments,
        });
        if (typeof onChunkTranscription === "function") {
          yield* attempt(() =>
            onChunkTranscription({
              chunkIndex: chunk.chunkIndex,
              endMs: chunk.endMs,
              response: transcription,
              segments,
              startMs: chunk.startMs,
            }),
          );
        }
        concurrency.onSuccess();
      });

    const uploadChunks = Effect.gen(function* () {
      while (true) {
        while (uploads.size >= concurrency.current()) {
          yield* Effect.raceAllFirst([...uploads].map(Fiber.join));
        }
        const chunk = yield* nextChunk;
        if (!chunk) {
          break;
        }

        hasAnyChunk = true;
        maxChunkEndMs = Math.max(maxChunkEndMs, chunk.endMs);
        const audioBuffer = yield* buildChunkBuffer(session, chunk);
        const upload = yield* uploadChunk(chunk, audioBuffer).pipe(
          Effect.tap(() => Effect.sync(() => uploads.delete(upload))),
          Effect.tapError((error) => Deferred.fail(failedUpload, error)),
          Effect.forkScoped,
        );
        uploads.add(upload);
      }

      yield* Effect.forEach([...uploads], Fiber.join, {
        concurrency: "unbounded",
        discard: true,
      });
    });
    // The next chunk can take long, so a failure must not wait for it.
    yield* Effect.raceFirst(uploadChunks, Deferred.await(failedUpload));
    return { chunkTranscriptions, hasAnyChunk, maxChunkEndMs };
  }).pipe(Effect.scoped);
}

function transcribeSession({ details, requestId, session, step, ...work }) {
  return runLoggedStep({
    requestId,
    step,
    details: {
      sessionId: session.sessionId,
      deliveryMode: session.profile.mode,
      ...details,
    },
    successDetails: (transcription) => ({
      sessionId: session.sessionId,
      hasText: Boolean(transcription.text?.trim()),
      segmentCount: transcription.segments?.length ?? 0,
    }),
    operation: () =>
      Effect.gen(function* () {
        const { chunkTranscriptions, hasAnyChunk, maxChunkEndMs } =
          yield* transcribeQueuedChunks({ ...work, session });

        if (chunkTranscriptions.size === 0) {
          const diagnostics = buildZeroOutputSessionDiagnostics({
            chunkTranscriptions,
            hasAnyChunk,
            maxChunkEndMs,
            session,
          });
          logStage(requestId, `${step} completed with zero outputs`, {
            ...diagnostics,
          });
          return yield* Effect.fail(
            createStageError(
              "session-zero-transcribable-chunks",
              new Error("Container session produced no transcribable chunks"),
              diagnostics,
            ),
          );
        }

        return mergeWhisperResponses(
          [...chunkTranscriptions.entries()]
            .sort(([leftIndex], [rightIndex]) => leftIndex - rightIndex)
            .map(([, transcription]) => transcription),
          Math.max(
            session.mediaDurationMs ?? 0,
            getSessionMediaDurationMs(session),
            maxChunkEndMs,
          ),
        );
      }),
  });
}

export function transcribeSessionWithGroq({
  groqApiKey,
  maxConcurrency,
  minConcurrency,
  maxAttempts,
  onChunkPlan = null,
  onChunkTranscription = null,
  requestId,
  session,
}) {
  let queuedChunkCount = 0;
  const nextChunk = getNextSessionChunk(session).pipe(
    Effect.tap((chunk) =>
      attempt(() => {
        // Streamed sources only know their chunk count once
        // the source has been read to the end.
        if (typeof onChunkPlan === "function") {
          if (chunk && queuedChunkCount === 0) {
            onChunkPlan({});
          } else if (!chunk && queuedChunkCount > 0) {
            onChunkPlan({
              chunkCount: queuedChunkCount,
              mediaDurationMs: getSessionMediaDurationMs(session),
            });
          }
        }
        if (chunk) {
          queuedChunkCount += 1;
        }
      }),
    ),
  );

  return transcribeSession({
    details: { maxConcurrency, minConcurrency, maxAttempts },
    maxConcurrency,
    minConcurrency,
    nextChunk,
    onChunkTranscription,
    requestId,
    session,
    step: "session-groq-transcription",
    transcribeChunk: (chunkAudio) =>
      transcribeChunkBufferWithGroqRetry({
        ...chunkAudio,
        groqApiKey,
        maxAttempts:
          session.chunkStrategy.maxTranscriptionAttempts ?? maxAttempts,
        requestId,
        timeoutMs:
          session.chunkStrategy.providerFetchTimeoutMs ??
          GROQ_TRANSCRIPTION_FETCH_TIMEOUT_MS,
      }),
  });
}

export function transcribeSessionWithDeepInfra({
  deepinfraApiKey,
  maxAttempts,
  maxConcurrency,
  requestId,
  session,
}) {
  return transcribeSession({
    details: { maxConcurrency, maxAttempts, model: DEEPINFRA_SPEECH_MODEL },
    maxConcurrency,
    minConcurrency: maxConcurrency,
    nextChunk: getNextSessionChunk(session),
    onChunkTranscription: null,
    requestId,
    session,
    step: "session-deepinfra-transcription",
    transcribeChunk: ({ audioBuffer, chunkIndex, contentType, fileName }) =>
      transcribeChunkBufferWithDeepInfraRetry({
        audioBuffer,
        chunkIndex,
        contentType,
        deepinfraApiKey,
        fileName,
        maxAttempts,
        requestId,
      }),
  });
}
