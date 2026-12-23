import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createWriteStream } from "node:fs";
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
  createTimeoutError,
  normalizeMissingAudioStreamError,
  serializeErrorDetails,
} from "./worker-errors.mjs";
import { fetchPublicRemoteUrl } from "./remote-destination.mjs";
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

const DIRECT_MEDIA_DOWNLOAD_MAX_BYTES = 1024 * 1024 * 1024;
const DIRECT_MEDIA_HEAD_TIMEOUT_MS = 15 * 1000;
const DIRECT_MEDIA_DOWNLOAD_TIMEOUT_MS = 10 * 60 * 1000;

async function transcribeMediaUrlWithDeepInfra({
  chunkStrategy = null,
  deepinfraApiKey,
  maxAttempts,
  maxConcurrency,
  mediaUrl,
  requestId,
}) {
  const sourceType = inferSourceTypeFromMediaUrl(mediaUrl);
  let session = null;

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
    operation: async () => {
      try {
        session = await createAudioSession({
          chunkStrategy,
          forceTranscode: true,
          mediaUrl,
          requestId,
          sourceType,
        });

        const transcription = await transcribeSessionWithDeepInfra({
          deepinfraApiKey,
          maxAttempts,
          maxConcurrency,
          requestId,
          session,
        });

        await closeSession(session, "completed");
        return transcription;
      } catch (error) {
        await closeSession(session, "failed");
        throw error;
      }
    },
  });
}

async function shouldDownloadDirectMediaOnce({ mediaUrl, requestId }) {
  const protocol = new URL(mediaUrl).protocol;
  if (
    isLikelyHlsUrl(mediaUrl) ||
    (protocol !== "https:" && protocol !== "http:")
  ) {
    return false;
  }

  const controller = new AbortController();
  const timeoutHandle = setTimeout(() => {
    controller.abort(
      createTimeoutError(
        `Direct media HEAD timed out after ${DIRECT_MEDIA_HEAD_TIMEOUT_MS}ms`,
      ),
    );
  }, DIRECT_MEDIA_HEAD_TIMEOUT_MS);
  let result;
  try {
    result = await fetchPublicRemoteUrl(mediaUrl, {
      method: "HEAD",
      signal: controller.signal,
    });
  } catch (error) {
    throw createStageError("direct-media-head", error, {
      mediaUrlHost: new URL(mediaUrl).host,
    });
  } finally {
    clearTimeout(timeoutHandle);
  }

  const { response } = result;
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
    mediaUrlHost: new URL(mediaUrl).host,
    status: response.status,
  });

  return downloadOnce;
}

async function downloadDirectMediaToFile({ mediaUrl, outputPath, requestId }) {
  return runLoggedStep({
    requestId,
    step: "direct-media-download",
    details: {
      maxBytes: DIRECT_MEDIA_DOWNLOAD_MAX_BYTES,
      mediaUrlHost: new URL(mediaUrl).host,
      timeoutMs: DIRECT_MEDIA_DOWNLOAD_TIMEOUT_MS,
    },
    successDetails: (downloadedBytes) => ({ downloadedBytes }),
    operation: async () => {
      const controller = new AbortController();
      const timeoutHandle = setTimeout(() => {
        controller.abort(
          createTimeoutError(
            `Direct media download timed out after ${DIRECT_MEDIA_DOWNLOAD_TIMEOUT_MS}ms`,
          ),
        );
      }, DIRECT_MEDIA_DOWNLOAD_TIMEOUT_MS);
      let downloadedBytes = 0;
      try {
        const { response } = await fetchPublicRemoteUrl(mediaUrl, {
          signal: controller.signal,
        });
        if (!response.ok || !response.body) {
          throw new Error(`Direct media download failed (${response.status})`);
        }

        await pipeline(
          Readable.fromWeb(response.body),
          async function* (source) {
            for await (const chunk of source) {
              downloadedBytes += chunk.length;
              if (downloadedBytes > DIRECT_MEDIA_DOWNLOAD_MAX_BYTES) {
                throw new Error(
                  `Direct media download exceeded ${DIRECT_MEDIA_DOWNLOAD_MAX_BYTES} bytes`,
                );
              }
              yield chunk;
            }
          },
          createWriteStream(outputPath),
        );
      } catch (error) {
        throw createStageError("direct-media-download", error, {
          downloadedBytes,
          mediaUrlHost: new URL(mediaUrl).host,
        });
      } finally {
        clearTimeout(timeoutHandle);
      }

      return downloadedBytes;
    },
  });
}

async function transcribeLocalMediaFileWithGroq({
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
  const chunkStrategy = normalizeChunkStrategy(rawChunkStrategy);
  const chunkMaxAttempts =
    chunkStrategy.maxTranscriptionAttempts ?? maxAttempts;
  const chunkFetchTimeoutMs =
    chunkStrategy.providerFetchTimeoutMs ?? GROQ_TRANSCRIPTION_FETCH_TIMEOUT_MS;
  const groqSections = createHedgedGroqSections(
    ({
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
  );

  return runLoggedStep({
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
}

async function transcribeMediaUrlWithGroq({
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
  let session = null;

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
    operation: async () => {
      if (
        !hlsDirectMode &&
        (await shouldDownloadDirectMediaOnce({ mediaUrl, requestId }))
      ) {
        return transcribeLocalMediaFileWithGroq({
          chunkStrategy,
          groqApiKey,
          logger,
          maxAttempts,
          maxConcurrency,
          minConcurrency,
          onChunkPlan,
          onChunkTranscription,
          requestId,
          sourceType,
          writeSourceMedia: async (tempDir) => {
            const mediaPath = join(tempDir, "source-media");
            await downloadDirectMediaToFile({
              mediaUrl,
              outputPath: mediaPath,
              requestId,
            });
            return mediaPath;
          },
        });
      }

      try {
        session = await createAudioSession({
          chunkStrategy,
          forceTranscode: shouldForceTranscode,
          mediaUrl,
          requestId,
          deferProducer: hlsDirectMode,
          hlsDirectMode,
          sourceType,
        });

        const transcription = hlsDirectMode
          ? await transcribeHlsSessionWithGroq({
              fixtureChunkResponsesByIndex,
              groqApiKey,
              logger,
              maxConcurrency,
              minConcurrency,
              maxAttempts,
              onChunkPlan,
              onChunkTranscription,
              requestId,
              session,
            })
          : await transcribeSessionWithGroq({
              groqApiKey,
              maxConcurrency,
              minConcurrency,
              maxAttempts,
              onChunkPlan,
              onChunkTranscription,
              requestId,
              session,
            });

        await closeSession(session, "completed");
        return transcription;
      } catch (error) {
        await closeSession(session, "failed");
        throw error;
      }
    },
  });
}

export async function transcribeUploadedMediaBytesWithGroq({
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
  let session = null;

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
    operation: async () => {
      try {
        session = await createAudioSession({
          chunkStrategy,
          requestId,
          deferProducer: true,
          forceTranscode: true,
          sourceType: "uploaded_media_bytes",
          inputFormatHint,
        });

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
        await closeSession(session, "completed");
        return transcription;
      } catch (error) {
        await closeSession(session, "failed");
        throw error;
      }
    },
  });
}

export async function transcribeMediaUrlDirect({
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
    operation: async () => {
      if (
        ENABLE_DEEPINFRA_PRIMARY_TRANSCRIPTION &&
        deepinfraApiKey?.trim() &&
        !fixtureChunkResponsesByIndex
      ) {
        try {
          const deepinfraTranscription = await transcribeMediaUrlWithDeepInfra({
            chunkStrategy,
            deepinfraApiKey,
            maxAttempts,
            maxConcurrency,
            mediaUrl,
            requestId,
          });

          if (
            groqApiKey?.trim() &&
            isSuspiciousLowCoverageTranscription(deepinfraTranscription)
          ) {
            logStage(
              requestId,
              "DeepInfra primary transcription had suspiciously low coverage; falling back to Groq",
              {
                coverageSeconds: getTranscriptionSegmentCoverageSeconds(
                  deepinfraTranscription,
                ),
                mediaDurationSeconds: getTranscriptionMediaDurationSeconds(
                  deepinfraTranscription,
                ),
                segmentCount: deepinfraTranscription.segments?.length ?? 0,
                textLength: deepinfraTranscription.text?.length ?? 0,
              },
            );
          } else {
            return deepinfraTranscription;
          }
        } catch (error) {
          logStage(
            requestId,
            "DeepInfra primary transcription failed; falling back to Groq",
            {
              errorDetails: serializeErrorDetails(error),
              mediaUrlHost: new URL(mediaUrl).host,
              hasGroqFallback: Boolean(groqApiKey?.trim()),
            },
          );

          if (!groqApiKey?.trim()) {
            throw error;
          }
        }
      }

      if (!groqApiKey?.trim()) {
        throw new Error("Missing GROQ_API_KEY configuration");
      }

      return transcribeMediaUrlWithGroq({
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
    },
  });
}
