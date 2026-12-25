import { Effect } from "effect";
import { readFile } from "node:fs/promises";
import { findSegmentWindowForRange } from "./hls-playlist.mjs";
import { join } from "node:path";
import { runWithRetry } from "./operation-retry.mjs";
import { chooseTargetChunkDurationMs } from "./hls-chunk-plans.mjs";
import { logStage } from "./stage-log.mjs";
import { buildSegmentHlsFfmpegInput } from "./hls-ffmpeg-input.mjs";
import {
  formatSeconds,
  parseSilenceBoundaryMs,
  runFfmpegCommandWithTimeout,
} from "./ffmpeg-process.mjs";
import {
  SILENCE_MIN_DURATION_SECONDS,
  SILENCE_THRESHOLD_DB,
} from "./worker-config.mjs";
import { attempt, withTempDir } from "./worker-effects.mjs";
import {
  createStageError,
  normalizeMissingAudioStreamError,
} from "./worker-errors.mjs";

const HLS_SILENCE_ANALYSIS_TIMEOUT_MS = 5 * 60 * 1000;
const HLS_SILENCE_ANALYSIS_MAX_ATTEMPTS = 2;
const DEFAULT_HLS_SILENCE_ANALYSIS_SCAN_CONCURRENCY = 4;
const HLS_CHUNK_REMUX_TIMEOUT_MS = 120 * 1000;
const HLS_CHUNK_REMUX_MAX_ATTEMPTS = 2;

export function detectRemoteHlsSilenceBoundaries(params) {
  return runWithRetry({
    details: {
      mediaPlaylistUrl: params.mediaPlaylistUrl,
      timeoutMs: HLS_SILENCE_ANALYSIS_TIMEOUT_MS,
    },
    maxAttempts: HLS_SILENCE_ANALYSIS_MAX_ATTEMPTS,
    requestId: params.requestId,
    stage: "hls-silence-analysis",
    operation: () =>
      Effect.gen(function* () {
        const startedAt = Date.now();
        const silenceBoundariesMs = [];
        const targetChunkDurationMs = chooseTargetChunkDurationMs({
          mediaDurationMs: params.mediaDurationMs,
          shortTargetChunkDurationMs:
            params.chunkStrategy.shortTargetChunkDurationMs,
          longTargetChunkDurationMs:
            params.chunkStrategy.longTargetChunkDurationMs,
          longFormDurationThresholdMs:
            params.chunkStrategy.longFormDurationThresholdMs,
          effectiveUploadBudgetBytes:
            params.chunkStrategy.effectiveUploadBudgetBytes,
          bitrateBitsPerSecond: params.bitrateBitsPerSecond,
        });
        const scanWindows = [];
        for (
          let targetBoundaryMs = targetChunkDurationMs;
          targetBoundaryMs < params.mediaDurationMs;
          targetBoundaryMs += targetChunkDurationMs
        ) {
          const startMs = Math.max(
            0,
            targetBoundaryMs - params.chunkStrategy.silenceSearchWindowBeforeMs,
          );
          const endMs = Math.min(
            params.mediaDurationMs,
            targetBoundaryMs + params.chunkStrategy.silenceSearchWindowAfterMs,
          );
          if (endMs <= startMs) {
            continue;
          }
          scanWindows.push({
            targetBoundaryMs,
            startMs,
            endMs,
          });
        }

        logStage(params.requestId, "Starting focused HLS silence analysis", {
          mediaPlaylistUrl: params.mediaPlaylistUrl,
          scanConcurrency: Math.min(
            DEFAULT_HLS_SILENCE_ANALYSIS_SCAN_CONCURRENCY,
            scanWindows.length,
          ),
          scanWindowCount: scanWindows.length,
          targetChunkDurationMs,
        });

        const consumeWindow = (window, windowIndex) =>
          Effect.gen(function* () {
            const segmentWindow = findSegmentWindowForRange(
              params.segmentEntries,
              window.startMs,
              window.endMs,
            );
            yield* withTempDir("memex-hls-silence-scan-", (tempDir) =>
              Effect.gen(function* () {
                const ffmpegInput = yield* buildSegmentHlsFfmpegInput({
                  directory: tempDir,
                  mediaPlaylistUrl: params.mediaPlaylistUrl,
                  mediaSequence: segmentWindow.startIndex,
                  playlistName: "window.m3u8",
                  segmentDownloads: params.segmentDownloads,
                  segments: segmentWindow.segments,
                });

                yield* runFfmpegCommandWithTimeout({
                  args: [
                    "-hide_banner",
                    "-nostdin",
                    "-loglevel",
                    "info",
                    ...ffmpegInput.args,
                    "-map",
                    "0:a:0",
                    "-af",
                    `silencedetect=n=${SILENCE_THRESHOLD_DB}dB:d=${SILENCE_MIN_DURATION_SECONDS}`,
                    "-f",
                    "null",
                    "-",
                  ],
                  cwd: tempDir,
                  requestId: params.requestId,
                  stage: "hls-silence-analysis",
                  env: ffmpegInput.env,
                  stdinText: ffmpegInput.stdinText,
                  stderrLineHandler: (line) => {
                    const boundaryMs = parseSilenceBoundaryMs(line);
                    if (boundaryMs == null) {
                      return;
                    }

                    const absoluteBoundaryMs =
                      segmentWindow.playlistStartMs + boundaryMs;
                    if (
                      absoluteBoundaryMs <= window.startMs ||
                      absoluteBoundaryMs >= window.endMs ||
                      absoluteBoundaryMs >= params.mediaDurationMs
                    ) {
                      return;
                    }

                    if (!silenceBoundariesMs.includes(absoluteBoundaryMs)) {
                      silenceBoundariesMs.push(absoluteBoundaryMs);
                    }
                  },
                  timeoutMs: HLS_SILENCE_ANALYSIS_TIMEOUT_MS,
                });
              }),
            );

            logStage(
              params.requestId,
              "Completed focused HLS silence scan window",
              {
                endMs: window.endMs,
                segmentWindowCount: segmentWindow.segments.length,
                segmentWindowEndIndex: segmentWindow.endIndex,
                segmentWindowStartIndex: segmentWindow.startIndex,
                startMs: window.startMs,
                targetBoundaryMs: window.targetBoundaryMs,
                windowIndex,
              },
            );
          });

        yield* Effect.forEach(scanWindows, consumeWindow, {
          concurrency: DEFAULT_HLS_SILENCE_ANALYSIS_SCAN_CONCURRENCY,
          discard: true,
        });

        silenceBoundariesMs.sort((left, right) => left - right);

        logStage(params.requestId, "Completed focused HLS silence analysis", {
          analysisDurationMs: Date.now() - startedAt,
          firstSilenceBoundaryMs: silenceBoundariesMs[0] ?? null,
          lastSilenceBoundaryMs:
            silenceBoundariesMs[silenceBoundariesMs.length - 1] ?? null,
          mediaPlaylistUrl: params.mediaPlaylistUrl,
          scanWindowCount: scanWindows.length,
          silenceBoundaryCount: silenceBoundariesMs.length,
          targetChunkDurationMs,
        });

        return {
          silenceBoundariesMs,
          analysisDurationMs: Date.now() - startedAt,
        };
      }),
  });
}

export function remuxHlsChunkBuffer(params) {
  return runWithRetry({
    details: {
      chunkIndex: params.chunk.chunkIndex,
      cutReason: params.chunk.cutReason,
      durationMs: params.chunk.endMs - params.chunk.startMs,
      endMs: params.chunk.endMs,
      mediaPlaylistUrl: params.mediaPlaylistUrl,
      startMs: params.chunk.startMs,
      timeoutMs: HLS_CHUNK_REMUX_TIMEOUT_MS,
    },
    maxAttempts: HLS_CHUNK_REMUX_MAX_ATTEMPTS,
    requestId: params.requestId,
    stage: "hls-chunk-remux",
    operation: () =>
      withTempDir("memex-hls-remux-", (tempDir) =>
        Effect.gen(function* () {
          const remuxStartedAt = Date.now();
          const segmentWindow = findSegmentWindowForRange(
            params.segmentEntries,
            params.chunk.startMs,
            params.chunk.endMs,
          );
          const relativeStartMs = Math.max(
            0,
            params.chunk.startMs - segmentWindow.playlistStartMs,
          );
          const playlistWindowDurationMs =
            segmentWindow.playlistEndMs - segmentWindow.playlistStartMs;
          logStage(params.requestId, "Starting HLS chunk remux", {
            chunkIndex: params.chunk.chunkIndex,
            cutReason: params.chunk.cutReason,
            durationMs: params.chunk.endMs - params.chunk.startMs,
            endMs: params.chunk.endMs,
            estimatedBytes: params.chunk.estimatedBytes ?? null,
            playlistWindowDurationMs,
            relativeStartMs,
            segmentWindowEndIndex: segmentWindow.endIndex,
            segmentWindowStartIndex: segmentWindow.startIndex,
            segmentWindowCount: segmentWindow.segments.length,
            startMs: params.chunk.startMs,
            targetBoundaryMs: params.chunk.targetBoundaryMs,
          });

          const ffmpegInput = yield* buildSegmentHlsFfmpegInput({
            directory: tempDir,
            mediaPlaylistUrl: params.mediaPlaylistUrl,
            mediaSequence: segmentWindow.startIndex,
            playlistName: "chunk.m3u8",
            segmentDownloads: params.segmentDownloads,
            segments: segmentWindow.segments,
          });
          const downloadDurationMs = Date.now() - remuxStartedAt;

          const outputPath = join(tempDir, "chunk.m4a");
          yield* runFfmpegCommandWithTimeout({
            args: [
              "-hide_banner",
              "-nostdin",
              "-loglevel",
              "error",
              "-fflags",
              "+genpts",
              ...ffmpegInput.args,
              "-map",
              "0:a:0",
              "-ss",
              formatSeconds(relativeStartMs),
              "-t",
              formatSeconds(params.chunk.endMs - params.chunk.startMs),
              "-c:a",
              "copy",
              "-f",
              "ipod",
              outputPath,
            ],
            cwd: tempDir,
            requestId: params.requestId,
            stage: "hls-chunk-remux",
            env: ffmpegInput.env,
            stdinText: ffmpegInput.stdinText,
            timeoutMs: HLS_CHUNK_REMUX_TIMEOUT_MS,
          }).pipe(
            Effect.mapError((error) => {
              const normalizedError = normalizeMissingAudioStreamError(
                error,
                "hls-chunk-remux",
                {
                  chunkIndex: params.chunk.chunkIndex,
                  mediaPlaylistUrl: params.mediaPlaylistUrl,
                },
              );
              if (normalizedError !== error) {
                logStage(
                  params.requestId,
                  "HLS chunk remux detected no audio stream",
                  {
                    chunkIndex: params.chunk.chunkIndex,
                    mediaPlaylistUrl: params.mediaPlaylistUrl,
                  },
                );
              }
              return normalizedError;
            }),
          );

          const output = yield* attempt((signal) =>
            readFile(outputPath, { signal }),
          );
          if (output.length === 0) {
            return yield* Effect.fail(
              createStageError(
                "hls-chunk-remux",
                new Error("ffmpeg HLS remux produced an empty output"),
                {
                  chunkIndex: params.chunk.chunkIndex,
                  mediaPlaylistUrl: params.mediaPlaylistUrl,
                },
              ),
            );
          }

          logStage(params.requestId, "Completed HLS chunk remux", {
            actualOutputBytes: output.length,
            chunkIndex: params.chunk.chunkIndex,
            downloadDurationMs,
            playlistWindowDurationMs,
            remuxDurationMs: Date.now() - remuxStartedAt,
          });

          return {
            buffer: output,
            remuxDurationMs: Date.now() - remuxStartedAt,
          };
        }),
      ),
  });
}
