import { Effect } from "effect";
import { parseRemoteHlsMediaPlaylist } from "./hls-playlist.mjs";
import { createHedgedGroqSections } from "./groq-section-hedge.mjs";
import { transcribeHlsStreamWithGroq } from "./hls-streaming-groq.mjs";
import { emitTranscriptionSummary, logStage } from "./stage-log.mjs";
import { mergeWhisperResponses, offsetSegments } from "./whisper-responses.mjs";
import { createHlsSegmentDownloads } from "./hls-ffmpeg-input.mjs";
import { resolveHlsMediaPlaylist } from "./hls-media-playlist.mjs";
import { assertHlsSegmentsAllowed } from "./remote-destination.mjs";
import {
  GROQ_TRANSCRIPTION_FETCH_TIMEOUT_MS,
  HLS_CHUNK_REMUX_MAX_CONCURRENCY,
  HLS_SEGMENT_DOWNLOAD_CONCURRENCY,
  HLS_SEGMENT_FETCH_TIMEOUT_MS,
  SILENCE_MIN_DURATION_SECONDS,
  SILENCE_THRESHOLD_DB,
} from "./worker-config.mjs";
import { transcribeChunkBufferWithGroqRetry } from "./groq-transcription.mjs";
import { isFixtureFileUrl } from "./transcription-fixtures.mjs";
import { attempt, attemptSync } from "./worker-effects.mjs";
import { normalizeMissingAudioStreamError } from "./worker-errors.mjs";
import { runFfmpegCommandWithTimeout } from "./ffmpeg-process.mjs";

function replayFixtureHlsChunks({
  fixtureChunkResponsesByIndex,
  mediaDurationMs,
  onChunkPlan,
  onChunkTranscription,
  requestId,
}) {
  return Effect.gen(function* () {
    const entries = [...fixtureChunkResponsesByIndex.entries()].sort(
      ([leftIndex], [rightIndex]) => leftIndex - rightIndex,
    );
    if (entries.length === 0) {
      return yield* Effect.fail(
        new Error("Fixture HLS replay produced no chunk outputs"),
      );
    }
    onChunkPlan?.({ chunkCount: entries.length, mediaDurationMs });
    const orderedTranscriptions = [];
    for (const [chunkIndex, fixtureChunk] of entries) {
      logStage(
        requestId,
        "Using recorded fixture chunk transcription response",
        {
          chunkIndex,
          fixtureChunkEndMs: fixtureChunk.endMs,
          fixtureChunkStartMs: fixtureChunk.startMs,
        },
      );
      const segments = offsetSegments(
        fixtureChunk.response.segments,
        (fixtureChunk.startMs ?? 0) / 1000,
      );
      orderedTranscriptions.push({
        ...fixtureChunk.response,
        segments,
      });
      if (typeof onChunkTranscription === "function") {
        yield* attempt(() =>
          onChunkTranscription({
            chunkIndex,
            contentType: "audio/mp4",
            cutReason: "fixture-replay",
            endMs: fixtureChunk.endMs ?? null,
            fileName: `chunk-${chunkIndex}.m4a`,
            response: fixtureChunk.response,
            segments,
            source: "fixture",
            startMs: fixtureChunk.startMs ?? null,
          }),
        );
      }
    }
    return mergeWhisperResponses(orderedTranscriptions, mediaDurationMs);
  });
}

export function transcribeHlsSessionWithGroq({
  fixtureChunkResponsesByIndex = null,
  groqApiKey,
  logger = null,
  minConcurrency,
  maxAttempts,
  onChunkPlan = null,
  onChunkTranscription = null,
  requestId,
  session,
}) {
  return Effect.gen(function* () {
    const startedAt = Date.now();
    if (!session.mediaUrl) {
      return yield* Effect.fail(new Error("HLS session is missing mediaUrl"));
    }
    const segmentDownloads = createHlsSegmentDownloads();

    logStage(requestId, "Starting HLS playlist resolution", {
      mediaUrl: session.mediaUrl,
    });

    const { mediaPlaylistUrl, mediaPlaylistContents } =
      yield* resolveHlsMediaPlaylist({
        requestId,
        sourceUrl: session.mediaUrl,
      });
    const { initSegmentUrl, segmentEntries, mediaDurationMs } =
      yield* attemptSync(() =>
        parseRemoteHlsMediaPlaylist({
          mediaPlaylistUrl,
          mediaPlaylistContents,
        }),
      );

    logStage(requestId, "Parsed HLS media playlist", {
      initSegmentPresent: Boolean(initSegmentUrl),
      mediaDurationMs,
      mediaPlaylistUrl,
      segmentCount: segmentEntries.length,
    });

    if (segmentEntries.length === 0) {
      return yield* Effect.fail(
        new Error("HLS playlist contained no audio segments"),
      );
    }

    yield* assertHlsSegmentsAllowed({
      initSegmentUrl,
      mediaPlaylistUrl,
      segmentEntries,
    });

    if (fixtureChunkResponsesByIndex) {
      return yield* replayFixtureHlsChunks({
        fixtureChunkResponsesByIndex,
        mediaDurationMs,
        onChunkPlan,
        onChunkTranscription,
        requestId,
      });
    }

    const chunkMaxAttempts =
      session.chunkStrategy.maxTranscriptionAttempts ?? maxAttempts;
    const chunkFetchTimeoutMs =
      session.chunkStrategy.providerFetchTimeoutMs ??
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
          preserveSourceEncoding: true,
          requestId,
          timeoutMs: chunkFetchTimeoutMs,
        }),
    });

    return yield* transcribeHlsStreamWithGroq({
      downloadConcurrency: HLS_SEGMENT_DOWNLOAD_CONCURRENCY,
      effectiveUploadBudgetBytes:
        session.chunkStrategy.effectiveUploadBudgetBytes,
      forceChunking: session.chunkStrategy.forceChunking === true,
      isFixtureFileUrl,
      logStage,
      logSummary: (summary) =>
        emitTranscriptionSummary(logger, {
          ...summary,
          ...groqSections.getStats(),
        }),
      mediaDurationMs,
      mediaPlaylistUrl,
      normalizeMissingAudioStreamError,
      offsetSegments,
      onChunkPlan,
      onChunkTranscription,
      remuxMaxConcurrency: HLS_CHUNK_REMUX_MAX_CONCURRENCY,
      requestId,
      runFfmpegCommandWithTimeout,
      segmentDownloads,
      segmentEntries,
      segmentTimeoutMs: HLS_SEGMENT_FETCH_TIMEOUT_MS,
      silenceMinDurationSeconds: SILENCE_MIN_DURATION_SECONDS,
      silenceThresholdDb: SILENCE_THRESHOLD_DB,
      startedAt,
      transcribeSectionAudio: groqSections.transcribe,
      // Every ready section goes to Groq at once; the pool narrows only
      // after Groq answers 429 or 503.
      uploadMaxConcurrency: Number.POSITIVE_INFINITY,
      uploadMinConcurrency: minConcurrency,
    });
  }).pipe(Effect.scoped);
}
