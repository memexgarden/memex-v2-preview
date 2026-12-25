import { Effect } from "effect";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { parseRemoteHlsMediaPlaylist } from "./hls-playlist.mjs";
import { join } from "node:path";
import {
  findHlsPlanningBitrateBitsPerSecond,
  isLikelyHlsUrl,
  resolveHlsMediaPlaylist,
} from "./hls-media-playlist.mjs";
import {
  getRequestChunkStrategy,
  normalizeChunkStrategy,
} from "./chunk-strategy.mjs";
import {
  assertHlsSegmentsAllowed,
  downloadRemoteMediaToFile,
} from "./remote-destination.mjs";
import { runFfmpegCommandWithTimeout } from "./ffmpeg-process.mjs";
import {
  HLS_CHUNK_REMUX_MAX_CONCURRENCY,
  LOCAL_MEDIA_INPUT_ARGS,
  XAI_FILE_STT_AUDIO_EXTRACTION_TIMEOUT_MS,
  XAI_FILE_STT_DEFAULT_CHUNK_DURATION_SECONDS,
} from "./worker-config.mjs";
import { parseSegmentListEntry } from "./session-segments.mjs";
import {
  detectRemoteHlsSilenceBoundaries,
  remuxHlsChunkBuffer,
} from "./hls-chunk-remux.mjs";
import {
  buildHlsChunkPlans,
  shouldRunHlsSilenceAnalysis,
} from "./hls-chunk-plans.mjs";
import { logStage } from "./stage-log.mjs";
import { createHlsSegmentDownloads } from "./hls-ffmpeg-input.mjs";
import { attempt, attemptSync } from "./worker-effects.mjs";

export function splitMp4UrlForXaiChunks({
  chunkDurationSeconds,
  mediaUrl,
  requestId,
  tempDir,
}) {
  return Effect.gen(function* () {
    if (isLikelyHlsUrl(mediaUrl)) {
      return yield* splitHlsUrlForXaiChunks({
        chunkStrategy: normalizeChunkStrategy(
          getRequestChunkStrategy({ chunkDurationSeconds }),
        ),
        mediaUrl,
        requestId,
        tempDir,
      });
    }

    const chunksDir = join(tempDir, "video-chunks");
    const segmentListPath = join(chunksDir, "chunks.csv");
    const sourcePath = join(tempDir, "source-media");
    yield* attempt(() => mkdir(chunksDir, { recursive: true }));
    yield* downloadRemoteMediaToFile({ mediaUrl, pathFor: () => sourcePath });

    yield* runFfmpegCommandWithTimeout({
      args: [
        "-hide_banner",
        "-y",
        ...LOCAL_MEDIA_INPUT_ARGS,
        "-i",
        sourcePath,
        "-map",
        "0:v:0?",
        "-map",
        "0:a:0",
        "-f",
        "segment",
        "-segment_time",
        String(
          chunkDurationSeconds ?? XAI_FILE_STT_DEFAULT_CHUNK_DURATION_SECONDS,
        ),
        "-reset_timestamps",
        "1",
        "-segment_list",
        segmentListPath,
        "-segment_list_type",
        "csv",
        "-c",
        "copy",
        join(chunksDir, "chunk-%03d.mp4"),
      ],
      cwd: tempDir,
      requestId,
      stage: "xai-file-stt-video-chunking",
      timeoutMs: XAI_FILE_STT_AUDIO_EXTRACTION_TIMEOUT_MS,
    });

    const segmentList = yield* attempt((signal) =>
      readFile(segmentListPath, { encoding: "utf8", signal }),
    );
    const chunkEntries = segmentList
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .map(parseSegmentListEntry)
      .filter(Boolean);

    return chunkEntries.map((entry, index) => ({
      chunkIndex: index,
      contentType: "video/mp4",
      endSeconds: entry.endMs / 1000,
      fileName: entry.fileName,
      path: join(chunksDir, entry.fileName),
      startSeconds: entry.startMs / 1000,
    }));
  });
}

function splitHlsUrlForXaiChunks({
  chunkStrategy = normalizeChunkStrategy(null),
  mediaUrl,
  requestId,
  tempDir,
}) {
  return Effect.gen(function* () {
    const startedAt = Date.now();
    const chunksDir = join(tempDir, "hls-audio-chunks");
    yield* attempt(() => mkdir(chunksDir, { recursive: true }));

    const {
      mediaPlaylistUrl,
      mediaPlaylistContents,
      selectedAudioBitrateBitsPerSecond,
      selectedAudioSelectionReason,
      sourceUrlClassification,
    } = yield* resolveHlsMediaPlaylist({
      requestId,
      sourceUrl: mediaUrl,
    });
    const { initSegmentUrl, mediaDurationMs, segmentEntries } =
      yield* attemptSync(() =>
        parseRemoteHlsMediaPlaylist({
          mediaPlaylistUrl,
          mediaPlaylistContents,
        }),
      );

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

    const {
      bitrateBitsPerSecond: planningBitrateBitsPerSecond,
      source: bitrateSource,
    } = findHlsPlanningBitrateBitsPerSecond({
      initSegmentUrl,
      mediaPlaylistUrl,
      segmentEntries,
      selectedAudioBitrateBitsPerSecond,
    });
    const segmentDownloads = createHlsSegmentDownloads();
    const shouldRunSilenceAnalysis =
      shouldRunHlsSilenceAnalysis(mediaDurationMs);
    const silenceAnalysis = shouldRunSilenceAnalysis
      ? yield* detectRemoteHlsSilenceBoundaries({
          bitrateBitsPerSecond: planningBitrateBitsPerSecond,
          chunkStrategy,
          initSegmentUrl,
          mediaDurationMs,
          mediaPlaylistUrl,
          requestId,
          segmentDownloads,
          segmentEntries,
        })
      : {
          analysisDurationMs: 0,
          silenceBoundariesMs: [],
          skipped: true,
          skipReason: "disabled-for-long-form-hls",
        };
    const hlsChunkPlan = buildHlsChunkPlans({
      bitrateBitsPerSecond: planningBitrateBitsPerSecond,
      chunkStrategy,
      mediaDurationMs,
      segmentEntries,
      silenceBoundariesMs: silenceAnalysis.silenceBoundariesMs,
    });
    const hlsChunks = hlsChunkPlan.chunks;
    if (hlsChunks.length === 0) {
      return yield* Effect.fail(
        new Error("HLS processing produced no chunk plans"),
      );
    }

    const remuxConcurrency = HLS_CHUNK_REMUX_MAX_CONCURRENCY;

    logStage(requestId, "Prepared HLS xAI chunk plans", {
      bitrateSource,
      chunkCount: hlsChunks.length,
      maxChunkDurationMs: hlsChunkPlan.maxChunkDurationMs,
      mediaDurationMs,
      mediaPlaylistUrl,
      mergedTail: hlsChunkPlan.mergedTail,
      mergedTailDetails: hlsChunkPlan.mergedTailDetails ?? null,
      minChunkDurationMs: hlsChunkPlan.minChunkDurationMs,
      remuxConcurrency,
      segmentCount: segmentEntries.length,
      selectedAudioBitrateBitsPerSecond,
      selectedAudioSelectionReason,
      silenceAnalysisDurationMs: silenceAnalysis.analysisDurationMs,
      silenceAnalysisSkipped: silenceAnalysis.skipped === true,
      silenceAnalysisSkipReason:
        silenceAnalysis.skipped === true ? silenceAnalysis.skipReason : null,
      silenceBoundaryCount: silenceAnalysis.silenceBoundariesMs.length,
      sourceUrlClassification,
      targetChunkDurationMs: hlsChunkPlan.targetChunkDurationMs,
    });

    const mediaChunks = yield* Effect.forEach(
      hlsChunks,
      (chunk) =>
        Effect.gen(function* () {
          const { buffer: chunkBuffer, remuxDurationMs } =
            yield* remuxHlsChunkBuffer({
              chunk,
              initSegmentUrl,
              mediaPlaylistUrl,
              requestId,
              segmentDownloads,
              segmentEntries,
            });
          if (chunkBuffer.length > chunkStrategy.effectiveUploadBudgetBytes) {
            return yield* Effect.fail(
              new Error(
                `HLS xAI chunk ${chunk.chunkIndex} exceeded upload budget after remux (${chunkBuffer.length} > ${chunkStrategy.effectiveUploadBudgetBytes})`,
              ),
            );
          }

          const fileName = `chunk-${String(chunk.chunkIndex).padStart(3, "0")}.m4a`;
          const chunkPath = join(chunksDir, fileName);
          yield* attempt((signal) =>
            writeFile(chunkPath, chunkBuffer, { signal }),
          );

          logStage(requestId, "Prepared HLS xAI audio chunk", {
            actualOutputBytes: chunkBuffer.length,
            chunkIndex: chunk.chunkIndex,
            cutReason: chunk.cutReason,
            endMs: chunk.endMs,
            remuxDurationMs,
            startMs: chunk.startMs,
            targetBoundaryMs: chunk.targetBoundaryMs,
          });

          return {
            bytes: chunkBuffer.length,
            chunkIndex: chunk.chunkIndex,
            contentType: "audio/mp4",
            cutReason: chunk.cutReason,
            endSeconds: chunk.endMs / 1000,
            fileName,
            path: chunkPath,
            startSeconds: chunk.startMs / 1000,
          };
        }),
      { concurrency: Math.max(1, remuxConcurrency) },
    );

    mediaChunks.sort((left, right) => left.chunkIndex - right.chunkIndex);

    logStage(requestId, "Completed HLS xAI chunk preparation", {
      chunkCount: mediaChunks.length,
      elapsedMs: Date.now() - startedAt,
      mediaDurationMs,
      totalBytes: mediaChunks.reduce(
        (totalBytes, chunk) => totalBytes + (chunk.bytes ?? 0),
        0,
      ),
    });

    return mediaChunks;
  });
}
