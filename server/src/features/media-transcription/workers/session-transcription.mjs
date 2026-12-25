import { transcribeChunkBufferWithGroqRetry } from "./groq-transcription.mjs";
import { mergeWhisperResponses, offsetSegments } from "./whisper-responses.mjs";
import { logStage, runLoggedStep } from "./stage-log.mjs";
import {
  DEEPINFRA_SPEECH_MODEL,
  GROQ_TRANSCRIPTION_FETCH_TIMEOUT_MS,
} from "./worker-config.mjs";
import { getNextSessionChunk } from "./session-chunk-queue.mjs";
import {
  buildZeroOutputSessionDiagnostics,
  getSessionMediaDurationMs,
  runSessionStep,
} from "./session-state.mjs";
import { buildChunkBuffer } from "./session-chunk-audio.mjs";
import { attempt } from "./worker-effects.mjs";
import { createStageError } from "./worker-errors.mjs";
import { transcribeChunkBufferWithDeepInfraRetry } from "./deepinfra-transcription.mjs";

const GROQ_CONCURRENCY_REDUCE_STEP = 6;
const GROQ_CONCURRENCY_RECOVERY_STEP = 2;
const GROQ_SUCCESS_STREAK_FOR_RECOVERY = 6;

async function transcribeQueuedChunksWithGroq({
  chunkFetchTimeoutMs,
  chunkMaxAttempts,
  getNextChunk,
  groqApiKey,
  loadChunkAudio,
  maxConcurrency,
  minConcurrency,
  onChunkTranscription = null,
  requestId,
  session,
}) {
  const chunkTranscriptions = new Map();
  const inFlight = new Set();
  let currentConcurrency = maxConcurrency;
  let successStreak = 0;
  let maxChunkEndMs = 0;
  let hasAnyChunk = false;

  const waitForAvailableSlot = async () => {
    while (inFlight.size >= currentConcurrency) {
      await Promise.race(inFlight);
    }
  };

  const queueChunkTranscription = (
    chunk,
    { audioBuffer, contentType, fileName },
  ) => {
    const uploadPromise = (async () => {
      const transcription = await runSessionStep(
        session,
        transcribeChunkBufferWithGroqRetry({
          audioBuffer,
          chunkIndex: chunk.chunkIndex,
          contentType,
          fileName,
          groqApiKey,
          maxAttempts: chunkMaxAttempts,
          onBackpressure: () => {
            currentConcurrency = Math.max(
              minConcurrency,
              currentConcurrency - GROQ_CONCURRENCY_REDUCE_STEP,
            );
            successStreak = 0;
          },
          requestId,
          timeoutMs: chunkFetchTimeoutMs,
        }),
      );

      const segments = offsetSegments(
        transcription.segments,
        chunk.startMs / 1000,
      );
      chunkTranscriptions.set(chunk.chunkIndex, {
        ...transcription,
        segments,
      });
      if (typeof onChunkTranscription === "function") {
        await onChunkTranscription({
          chunkIndex: chunk.chunkIndex,
          endMs: chunk.endMs,
          response: transcription,
          segments,
          startMs: chunk.startMs,
        });
      }

      successStreak += 1;
      if (
        successStreak >= GROQ_SUCCESS_STREAK_FOR_RECOVERY &&
        currentConcurrency < maxConcurrency
      ) {
        currentConcurrency = Math.min(
          maxConcurrency,
          currentConcurrency + GROQ_CONCURRENCY_RECOVERY_STEP,
        );
        successStreak = 0;
      }
    })();

    inFlight.add(uploadPromise);
    void uploadPromise.then(
      () => {
        inFlight.delete(uploadPromise);
      },
      () => {
        // Keep failures in the queue so its next wait can propagate them.
      },
    );
  };

  while (true) {
    await waitForAvailableSlot();
    const chunk = await getNextChunk();
    if (!chunk) {
      break;
    }

    hasAnyChunk = true;
    maxChunkEndMs = Math.max(maxChunkEndMs, chunk.endMs);
    queueChunkTranscription(chunk, await loadChunkAudio(chunk));
  }

  await Promise.all(inFlight);

  return { chunkTranscriptions, hasAnyChunk, maxChunkEndMs };
}

function orderChunkTranscriptions(chunkTranscriptions) {
  return [...chunkTranscriptions.entries()]
    .sort(([leftIndex], [rightIndex]) => leftIndex - rightIndex)
    .map(([, transcription]) => transcription);
}

export async function transcribeSessionWithGroq({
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

  return runSessionStep(
    session,
    runLoggedStep({
      requestId,
      step: "session-groq-transcription",
      details: {
        sessionId: session.sessionId,
        maxConcurrency,
        minConcurrency,
        maxAttempts,
        deliveryMode: session.profile.mode,
      },
      successDetails: (transcription) => ({
        sessionId: session.sessionId,
        hasText: Boolean(transcription.text?.trim()),
        segmentCount: transcription.segments?.length ?? 0,
      }),
      operation: () =>
        attempt(async () => {
          const { chunkTranscriptions, hasAnyChunk, maxChunkEndMs } =
            await transcribeQueuedChunksWithGroq({
              chunkFetchTimeoutMs:
                session.chunkStrategy.providerFetchTimeoutMs ??
                GROQ_TRANSCRIPTION_FETCH_TIMEOUT_MS,
              chunkMaxAttempts:
                session.chunkStrategy.maxTranscriptionAttempts ?? maxAttempts,
              getNextChunk: async () => {
                const chunk = await getNextSessionChunk(session);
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
                return chunk;
              },
              groqApiKey,
              loadChunkAudio: async (chunk) => {
                const contentType = session.profile.contentType;
                return {
                  audioBuffer: await buildChunkBuffer(session, chunk),
                  contentType,
                  fileName: `chunk-${chunk.chunkIndex}.${
                    contentType.includes("mp4") ? "m4a" : "mp3"
                  }`,
                };
              },
              maxConcurrency,
              minConcurrency,
              onChunkTranscription,
              requestId,
              session,
            });

          if (!hasAnyChunk || chunkTranscriptions.size === 0) {
            const diagnostics = buildZeroOutputSessionDiagnostics({
              chunkTranscriptions,
              hasAnyChunk,
              maxChunkEndMs,
              session,
            });

            logStage(
              requestId,
              "Session transcription completed with zero outputs",
              diagnostics,
            );

            throw createStageError(
              "session-zero-transcribable-chunks",
              new Error("Container session produced no transcribable chunks"),
              diagnostics,
            );
          }

          return mergeWhisperResponses(
            orderChunkTranscriptions(chunkTranscriptions),
            Math.max(
              session.mediaDurationMs ?? 0,
              getSessionMediaDurationMs(session),
              maxChunkEndMs,
            ),
          );
        }),
    }),
  );
}

export async function transcribeSessionWithDeepInfra({
  deepinfraApiKey,
  maxAttempts,
  maxConcurrency,
  requestId,
  session,
}) {
  return runSessionStep(
    session,
    runLoggedStep({
      requestId,
      step: "session-deepinfra-transcription",
      details: {
        sessionId: session.sessionId,
        maxConcurrency,
        maxAttempts,
        deliveryMode: session.profile.mode,
        model: DEEPINFRA_SPEECH_MODEL,
      },
      successDetails: (transcription) => ({
        sessionId: session.sessionId,
        hasText: Boolean(transcription.text?.trim()),
        segmentCount: transcription.segments?.length ?? 0,
      }),
      operation: () =>
        attempt(async () => {
          const chunkTranscriptions = new Map();
          const inFlight = new Set();
          let maxChunkEndMs = 0;
          let hasAnyChunk = false;

          const waitForAvailableSlot = async () => {
            while (inFlight.size >= maxConcurrency) {
              await Promise.race(inFlight);
            }
          };

          const queueChunkTranscription = (chunk, audioBuffer, contentType) => {
            const uploadPromise = (async () => {
              const transcription = await runSessionStep(
                session,
                transcribeChunkBufferWithDeepInfraRetry({
                  audioBuffer,
                  chunkIndex: chunk.chunkIndex,
                  contentType,
                  deepinfraApiKey,
                  fileName: `chunk-${chunk.chunkIndex}.${
                    contentType.includes("mp4") ? "m4a" : "mp3"
                  }`,
                  maxAttempts,
                  requestId,
                }),
              );

              chunkTranscriptions.set(chunk.chunkIndex, {
                ...transcription,
                segments: offsetSegments(
                  transcription.segments,
                  chunk.startMs / 1000,
                ),
              });
            })();

            inFlight.add(uploadPromise);
            void uploadPromise.then(
              () => {
                inFlight.delete(uploadPromise);
              },
              () => {
                // Keep failures in the queue so its next wait can propagate them.
              },
            );
          };

          while (true) {
            await waitForAvailableSlot();
            const chunk = await getNextSessionChunk(session);
            if (!chunk) {
              break;
            }

            hasAnyChunk = true;
            maxChunkEndMs = Math.max(maxChunkEndMs, chunk.endMs);

            const audioBuffer = await buildChunkBuffer(session, chunk);
            queueChunkTranscription(
              chunk,
              audioBuffer,
              session.profile.contentType,
            );
          }

          await Promise.all(inFlight);

          if (!hasAnyChunk || chunkTranscriptions.size === 0) {
            const diagnostics = buildZeroOutputSessionDiagnostics({
              chunkTranscriptions,
              hasAnyChunk,
              maxChunkEndMs,
              session,
            });

            logStage(
              requestId,
              "DeepInfra session transcription completed with zero outputs",
              diagnostics,
            );

            throw createStageError(
              "session-zero-transcribable-chunks",
              new Error("Container session produced no transcribable chunks"),
              diagnostics,
            );
          }

          const orderedTranscriptions = [...chunkTranscriptions.entries()]
            .sort(([leftIndex], [rightIndex]) => leftIndex - rightIndex)
            .map(([, transcription]) => transcription);

          return mergeWhisperResponses(
            orderedTranscriptions,
            Math.max(
              session.mediaDurationMs ?? 0,
              getSessionMediaDurationMs(session),
              maxChunkEndMs,
            ),
          );
        }),
    }),
  );
}
