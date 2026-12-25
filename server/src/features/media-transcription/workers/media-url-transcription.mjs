import { Effect, Exit, Result } from "effect";
import { Readable } from "node:stream";
import { createHedgedGroqSections } from "./groq-section-hedge.mjs";
import { transcribeLocalMediaWithGroq } from "./local-media-groq.mjs";
import { join } from "node:path";
import { inferSourceTypeFromMediaUrl } from "./direct-media-types.mjs";
import {
  emitTranscriptionSummary,
  logStage,
  runLoggedStep,
} from "./stage-log.mjs";
import {
  DEEPINFRA_SPEECH_MODEL,
  ENABLE_DEEPINFRA_PRIMARY_TRANSCRIPTION,
  ENABLE_HLS_DIRECT_SEGMENT_PIPELINE,
  GROQ_DEFAULT_MAX_ATTEMPTS,
  GROQ_DEFAULT_MAX_CONCURRENCY,
  GROQ_DEFAULT_MIN_CONCURRENCY,
  GROQ_TRANSCRIPTION_FETCH_TIMEOUT_MS,
  HLS_CHUNK_REMUX_MAX_CONCURRENCY,
  LOCAL_MEDIA_INPUT_ARGS,
  SILENCE_MIN_DURATION_SECONDS,
  SILENCE_THRESHOLD_DB,
} from "./worker-config.mjs";
import {
  createAudioSession,
  startSessionProducer,
} from "./session-producer.mjs";
import {
  transcribeSessionWithDeepInfra,
  transcribeSessionWithGroq,
} from "./session-transcription.mjs";
import { closeSession } from "./session-state.mjs";
import { isLikelyHlsUrl } from "./hls-media-playlist.mjs";
import {
  createStageError,
  normalizeMissingAudioStreamError,
  serializeErrorDetails,
} from "./worker-errors.mjs";
import {
  fetchPublicRemoteUrl,
  saveResponseBody,
} from "./remote-destination.mjs";
import { normalizeChunkStrategy } from "./chunk-strategy.mjs";
import { transcribeChunkBufferWithGroqRetry } from "./groq-transcription.mjs";
import {
  getTranscriptionMediaDurationSeconds,
  getTranscriptionSegmentCoverageSeconds,
  isSuspiciousLowCoverageTranscription,
  offsetSegments,
} from "./whisper-responses.mjs";
import { runFfmpegCommandWithTimeout } from "./ffmpeg-process.mjs";
import { transcribeHlsSessionWithGroq } from "./hls-session-transcription.mjs";
import { attempt, withTimeLimit } from "./worker-effects.mjs";

const DIRECT_MEDIA_DOWNLOAD_MAX_BYTES = 1024 * 1024 * 1024;
const DIRECT_MEDIA_HEAD_TIMEOUT_MS = 15 * 1000;
const DIRECT_MEDIA_DOWNLOAD_TIMEOUT_MS = 10 * 60 * 1000;

/** Closes the session when `use` ends, also when a stop ends it. */
function withAudioSession(options, use) {
  return Effect.acquireUseRelease(
    attempt(() => createAudioSession(options)),
    use,
    (session, exit) =>
      attempt(() =>
        closeSession(session, Exit.isSuccess(exit) ? "completed" : "failed"),
      ),
  );
}

function transcribeMediaUrlWithDeepInfra({
  chunkStrategy = null,
  deepinfraApiKey,
  maxAttempts,
  maxConcurrency,
  mediaUrl,
  requestId,
}) {
  const sourceType = inferSourceTypeFromMediaUrl(mediaUrl);

  return runLoggedStep({
    requestId,
    step: "deepinfra-direct-url-transcription",
    details: {
      maxAttempts,
      maxConcurrency,
      mediaUrlHost: new URL(mediaUrl).host,
      model: DEEPINFRA_SPEECH_MODEL,
      sourceType,
    },
    successDetails: (transcription) => ({
      hasText: Boolean(transcription.text?.trim()),
      segmentCount: transcription.segments?.length ?? 0,
    }),
    operation: () =>
      withAudioSession(
        {
          chunkStrategy,
          forceTranscode: true,
          mediaUrl,
          requestId,
          sourceType,
        },
        (session) =>
          attempt(() =>
            transcribeSessionWithDeepInfra({
              deepinfraApiKey,
              maxAttempts,
              maxConcurrency,
              requestId,
              session,
            }),
          ),
      ),
  });
}

function shouldDownloadDirectMediaOnce({ mediaUrl, requestId }) {
  return Effect.gen(function* () {
    const { host, protocol } = new URL(mediaUrl);
    if (
      isLikelyHlsUrl(mediaUrl) ||
      (protocol !== "https:" && protocol !== "http:")
    ) {
      return false;
    }

    const response = yield* withTimeLimit(
      fetchPublicRemoteUrl(mediaUrl, { method: "HEAD" }).pipe(
        Effect.map((result) => result.response),
        Effect.scoped,
      ),
      {
        message: "Direct media HEAD timed out",
        milliseconds: DIRECT_MEDIA_HEAD_TIMEOUT_MS,
      },
    ).pipe(
      Effect.mapError((error) =>
        createStageError("direct-media-head", error, { mediaUrlHost: host }),
      ),
    );
    const contentLength = Number.parseInt(
      response.headers.get("content-length") ?? "",
      10,
    );
    const downloadOnce =
      response.ok &&
      Number.isFinite(contentLength) &&
      contentLength > 0 &&
      contentLength <= DIRECT_MEDIA_DOWNLOAD_MAX_BYTES;

    logStage(requestId, "Resolved direct media download applicability", {
      contentLength: Number.isFinite(contentLength) ? contentLength : null,
      downloadOnce,
      maxBytes: DIRECT_MEDIA_DOWNLOAD_MAX_BYTES,
      mediaUrlHost: host,
      status: response.status,
    });

    return downloadOnce;
  });
}

function downloadDirectMediaToFile({ mediaUrl, outputPath, requestId }) {
  const mediaUrlHost = new URL(mediaUrl).host;
  return runLoggedStep({
    requestId,
    step: "direct-media-download",
    details: {
      maxBytes: DIRECT_MEDIA_DOWNLOAD_MAX_BYTES,
      mediaUrlHost,
      timeoutMs: DIRECT_MEDIA_DOWNLOAD_TIMEOUT_MS,
    },
    successDetails: (downloadedBytes) => ({ downloadedBytes }),
    operation: () =>
      withTimeLimit(
        Effect.gen(function* () {
          const { response } = yield* fetchPublicRemoteUrl(mediaUrl);
          if (!response.ok || !response.body) {
            return yield* Effect.fail(
              new Error(`Direct media download failed (${response.status})`),
            );
          }
          return yield* saveResponseBody({
            body: response.body,
            createSizeError: () =>
              new Error(
                `Direct media download exceeded ${DIRECT_MEDIA_DOWNLOAD_MAX_BYTES} bytes`,
              ),
            maxBytes: DIRECT_MEDIA_DOWNLOAD_MAX_BYTES,
            outputPath,
          });
        }).pipe(Effect.scoped),
        {
          message: "Direct media download timed out",
          milliseconds: DIRECT_MEDIA_DOWNLOAD_TIMEOUT_MS,
        },
      ).pipe(
        Effect.mapError((error) =>
          createStageError("direct-media-download", error, { mediaUrlHost }),
        ),
      ),
  });
}

function transcribeLocalMediaFileWithGroq({
  chunkStrategy: rawChunkStrategy = null,
  groqApiKey,
  logger = null,
  maxAttempts,
  minConcurrency,
  onChunkPlan = null,
  onChunkTranscription = null,
  requestId,
  sourceType,
  writeSourceMedia,
}) {
  return Effect.gen(function* () {
    const chunkStrategy = normalizeChunkStrategy(rawChunkStrategy);
    const chunkMaxAttempts =
      chunkStrategy.maxTranscriptionAttempts ?? maxAttempts;
    const chunkFetchTimeoutMs =
      chunkStrategy.providerFetchTimeoutMs ??
      GROQ_TRANSCRIPTION_FETCH_TIMEOUT_MS;
    const groqSections = createHedgedGroqSections({
      scope: yield* Effect.scope,
      transcribeSectionAudio: ({
        audioBuffer,
        chunkIndex,
        contentType,
        fileName,
        includeWordTimestamps,
        onBackpressure,
        onRetry,
        preserveSourceEncoding,
      }) =>
        transcribeChunkBufferWithGroqRetry({
          audioBuffer,
          chunkIndex,
          contentType,
          fileName,
          groqApiKey,
          includeWordTimestamps,
          maxAttempts: chunkMaxAttempts,
          onBackpressure,
          onRetry,
          preserveSourceEncoding,
          requestId,
          timeoutMs: chunkFetchTimeoutMs,
        }),
    });

    return yield* runLoggedStep({
      requestId,
      step: "groq-local-media-transcription",
      details: {
        chunkStrategy,
        maxAttempts,
        minConcurrency,
        sourceType,
      },
      successDetails: (transcription) => ({
        hasText: Boolean(transcription.text?.trim()),
        segmentCount: transcription.segments?.length ?? 0,
      }),
      operation: () =>
        transcribeLocalMediaWithGroq({
          createStageError,
          localMediaInputArgs: LOCAL_MEDIA_INPUT_ARGS,
          logStage,
          logSummary: (summary) =>
            emitTranscriptionSummary(logger, {
              ...summary,
              ...groqSections.getStats(),
            }),
          normalizeMissingAudioStreamError,
          offsetSegments,
          onChunkPlan,
          onChunkTranscription,
          remuxMaxConcurrency: HLS_CHUNK_REMUX_MAX_CONCURRENCY,
          requestId,
          runFfmpegCommandWithTimeout,
          silenceMinDurationSeconds: SILENCE_MIN_DURATION_SECONDS,
          silenceThresholdDb: SILENCE_THRESHOLD_DB,
          sourceType,
          transcribeSectionAudio: groqSections.transcribe,
          // Every ready section goes to Groq at once; the pool narrows
          // only after Groq answers 429 or 503.
          uploadMaxConcurrency: Number.POSITIVE_INFINITY,
          uploadMinConcurrency: minConcurrency,
          writeSourceMedia,
        }),
    });
  }).pipe(Effect.scoped);
}

function transcribeMediaUrlWithGroq({
  chunkStrategy = null,
  fixtureChunkResponsesByIndex = null,
  forceTranscode = false,
  groqApiKey,
  logger = null,
  maxAttempts,
  maxConcurrency,
  mediaMimeType = null,
  mediaUrl,
  minConcurrency,
  onChunkPlan = null,
  onChunkTranscription = null,
  requestId,
}) {
  const hlsDirectMode =
    ENABLE_HLS_DIRECT_SEGMENT_PIPELINE && isLikelyHlsUrl(mediaUrl);
  const shouldForceTranscode = forceTranscode && !hlsDirectMode;
  const sourceType = inferSourceTypeFromMediaUrl(mediaUrl);
  return runLoggedStep({
    requestId,
    step: "groq-direct-url-transcription",
    details: {
      forceTranscode: shouldForceTranscode,
      hlsDirectMode,
      maxAttempts,
      maxConcurrency,
      mediaMimeType,
      mediaUrlHost: new URL(mediaUrl).host,
      minConcurrency,
      sourceType,
    },
    successDetails: (transcription) => ({
      hasText: Boolean(transcription.text?.trim()),
      segmentCount: transcription.segments?.length ?? 0,
    }),
    operation: () =>
      Effect.gen(function* () {
        if (
          !hlsDirectMode &&
          (yield* shouldDownloadDirectMediaOnce({ mediaUrl, requestId }))
        ) {
          return yield* transcribeLocalMediaFileWithGroq({
            chunkStrategy,
            groqApiKey,
            logger,
            maxAttempts,
            minConcurrency,
            onChunkPlan,
            onChunkTranscription,
            requestId,
            sourceType,
            writeSourceMedia: (tempDir) => {
              const mediaPath = join(tempDir, "source-media");
              return downloadDirectMediaToFile({
                mediaUrl,
                outputPath: mediaPath,
                requestId,
              }).pipe(Effect.as(mediaPath));
            },
          });
        }

        return yield* withAudioSession(
          {
            chunkStrategy,
            forceTranscode: shouldForceTranscode,
            mediaUrl,
            requestId,
            deferProducer: hlsDirectMode,
            hlsDirectMode,
            sourceType,
          },
          (session) =>
            hlsDirectMode
              ? transcribeHlsSessionWithGroq({
                  fixtureChunkResponsesByIndex,
                  groqApiKey,
                  logger,
                  minConcurrency,
                  maxAttempts,
                  onChunkPlan,
                  onChunkTranscription,
                  requestId,
                  session,
                })
              : attempt(() =>
                  transcribeSessionWithGroq({
                    groqApiKey,
                    maxConcurrency,
                    minConcurrency,
                    maxAttempts,
                    onChunkPlan,
                    onChunkTranscription,
                    requestId,
                    session,
                  }),
                ),
        );
      }),
  });
}

export function transcribeUploadedMediaBytesWithGroq({
  bytes,
  chunkStrategy = null,
  groqApiKey,
  inputFormatHint = null,
  maxAttempts,
  maxConcurrency,
  minConcurrency,
  mimeType,
  requestId,
}) {
  return runLoggedStep({
    requestId,
    step: "groq-uploaded-bytes-transcription",
    details: {
      byteLength: bytes.byteLength,
      inputFormatHint,
      maxAttempts,
      maxConcurrency,
      mimeType,
      minConcurrency,
    },
    successDetails: (transcription) => ({
      hasText: Boolean(transcription.text?.trim()),
      segmentCount: transcription.segments?.length ?? 0,
    }),
    operation: () =>
      withAudioSession(
        {
          chunkStrategy,
          requestId,
          deferProducer: true,
          forceTranscode: true,
          sourceType: "uploaded_media_bytes",
          inputFormatHint,
        },
        (session) =>
          attempt(async () => {
            startSessionProducer(session, Readable.from(bytes), {
              inputFormatHint,
            });
            const transcription = await transcribeSessionWithGroq({
              groqApiKey,
              maxConcurrency,
              minConcurrency,
              maxAttempts,
              requestId,
              session,
            });
            await session.sourceUploadPromise;
            return transcription;
          }),
      ),
  });
}

export function transcribeMediaUrlDirect({
  chunkStrategy = null,
  deepinfraApiKey = null,
  fixtureChunkResponsesByIndex = null,
  forceTranscode = false,
  groqApiKey,
  logger = null,
  maxAttempts = GROQ_DEFAULT_MAX_ATTEMPTS,
  maxConcurrency = GROQ_DEFAULT_MAX_CONCURRENCY,
  mediaMimeType = null,
  mediaUrl,
  minConcurrency = GROQ_DEFAULT_MIN_CONCURRENCY,
  onChunkPlan = null,
  onChunkTranscription = null,
  requestId,
}) {
  const sourceType = inferSourceTypeFromMediaUrl(mediaUrl);

  return runLoggedStep({
    requestId,
    step: "direct-url-transcription",
    details: {
      deepinfraPrimary: Boolean(
        deepinfraApiKey?.trim() && !fixtureChunkResponsesByIndex,
      ),
      groqFallback: Boolean(groqApiKey?.trim()),
      forceTranscode,
      maxAttempts,
      maxConcurrency,
      mediaMimeType,
      mediaUrlHost: new URL(mediaUrl).host,
      minConcurrency,
      sourceType,
    },
    successDetails: (transcription) => ({
      hasText: Boolean(transcription.text?.trim()),
      segmentCount: transcription.segments?.length ?? 0,
    }),
    operation: () =>
      Effect.gen(function* () {
        if (
          ENABLE_DEEPINFRA_PRIMARY_TRANSCRIPTION &&
          deepinfraApiKey?.trim() &&
          !fixtureChunkResponsesByIndex
        ) {
          const outcome = yield* Effect.result(
            transcribeMediaUrlWithDeepInfra({
              chunkStrategy,
              deepinfraApiKey,
              maxAttempts,
              maxConcurrency,
              mediaUrl,
              requestId,
            }),
          );
          const hasGroqFallback = Boolean(groqApiKey?.trim());
          if (Result.isFailure(outcome)) {
            logStage(
              requestId,
              "DeepInfra primary transcription failed; falling back to Groq",
              {
                errorDetails: serializeErrorDetails(outcome.failure),
                mediaUrlHost: new URL(mediaUrl).host,
                hasGroqFallback,
              },
            );
            if (!hasGroqFallback) {
              return yield* Effect.fail(outcome.failure);
            }
          } else if (
            !hasGroqFallback ||
            !isSuspiciousLowCoverageTranscription(outcome.success)
          ) {
            return outcome.success;
          } else {
            logStage(
              requestId,
              "DeepInfra primary transcription had suspiciously low coverage; falling back to Groq",
              {
                coverageSeconds: getTranscriptionSegmentCoverageSeconds(
                  outcome.success,
                ),
                mediaDurationSeconds: getTranscriptionMediaDurationSeconds(
                  outcome.success,
                ),
                segmentCount: outcome.success.segments?.length ?? 0,
                textLength: outcome.success.text?.length ?? 0,
              },
            );
          }
        }

        if (!groqApiKey?.trim()) {
          return yield* Effect.fail(
            new Error("Missing GROQ_API_KEY configuration"),
          );
        }

        return yield* transcribeMediaUrlWithGroq({
          chunkStrategy,
          fixtureChunkResponsesByIndex,
          forceTranscode,
          groqApiKey,
          logger,
          maxAttempts,
          maxConcurrency,
          mediaMimeType,
          mediaUrl,
          minConcurrency,
          onChunkPlan,
          onChunkTranscription,
          requestId,
        });
      }),
  });
}
