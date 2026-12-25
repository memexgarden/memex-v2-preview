import { Effect, Result } from "effect";
import { readFile } from "node:fs/promises";
import {
  XAI_FILE_STT_DEFAULT_CHUNK_CONCURRENCY,
  XAI_FILE_STT_DEFAULT_CHUNK_DURATION_SECONDS,
  XAI_FILE_STT_DEFAULT_MIN_SPEAKER_RATIO,
  XAI_FILE_STT_DEFAULT_MIN_SPEAKER_SECONDS,
  XAI_FILE_STT_DEFAULT_RECONCILIATION_THRESHOLD,
  XAI_FILE_STT_DEFAULT_SAMPLE_SECONDS,
  XAI_FILE_STT_MAX_ATTEMPTS,
} from "./worker-config.mjs";
import { splitMp4UrlForXaiChunks } from "./xai-media-chunks.mjs";
import {
  buildFailedXaiFileSttResult,
  transcribeAudioFileWithXaiRetry,
} from "./xai-file-transcription.mjs";
import { logStage } from "./stage-log.mjs";
import { attempt, withTempDir } from "./worker-effects.mjs";
import { serializeErrorDetails } from "./worker-errors.mjs";
import {
  mapMergedXaiWordsToTranscriptionSegments,
  mergeChunkedXaiResponses,
} from "./diarized-segments.mjs";
import {
  buildGlobalSpeakerMapping,
  buildRankReconciliationTests,
  rankChunkSpeakers,
  summarizeSyntheticDiarization,
} from "./speaker-ranking.mjs";
import { createSyntheticSpeakerSampleAudioFromVideoChunks } from "./speaker-samples.mjs";

export function transcribeMp4UrlChunkedAudioFileWithXai({
  audioBitrate = "64k",
  chunkConcurrency = XAI_FILE_STT_DEFAULT_CHUNK_CONCURRENCY,
  chunkDurationSeconds,
  diarize = true,
  language = null,
  mediaUrl,
  minSpeakerRatio = XAI_FILE_STT_DEFAULT_MIN_SPEAKER_RATIO,
  minSpeakerSeconds = XAI_FILE_STT_DEFAULT_MIN_SPEAKER_SECONDS,
  onChunkPlan = null,
  onChunkTranscription = null,
  onSpeakerReconciliationStart = null,
  reconciliationThreshold = XAI_FILE_STT_DEFAULT_RECONCILIATION_THRESHOLD,
  requestId,
  sampleSeconds = XAI_FILE_STT_DEFAULT_SAMPLE_SECONDS,
  xaiApiKey,
}) {
  return withTempDir("xai-chunked-file-stt-", (tempDir) =>
    Effect.gen(function* () {
      const startedAt = Date.now();
      const mediaChunks = yield* splitMp4UrlForXaiChunks({
        chunkDurationSeconds,
        mediaUrl,
        requestId,
        tempDir,
      });
      if (typeof onChunkPlan === "function") {
        onChunkPlan({
          chunkCount: mediaChunks.length,
          mediaDurationMs:
            mediaChunks.length > 0
              ? mediaChunks.at(-1).endSeconds * 1000
              : null,
        });
      }
      const chunkResults = yield* Effect.forEach(
        mediaChunks,
        (chunk) =>
          Effect.gen(function* () {
            const chunkBuffer = yield* attempt((signal) =>
              readFile(chunk.path, { signal }),
            );
            const chunkStartedAt = Date.now();
            const xai = yield* transcribeAudioFileWithXaiRetry({
              audioBuffer: chunkBuffer,
              contentType: chunk.contentType,
              diarize,
              fileName: chunk.fileName,
              language,
              requestId,
              retryDetails: {
                chunkIndex: chunk.chunkIndex,
                endSeconds: chunk.endSeconds,
                startSeconds: chunk.startSeconds,
              },
              xaiApiKey,
            }).pipe(
              Effect.catch((error) =>
                Effect.sync(() => {
                  logStage(
                    requestId,
                    "xAI chunk transcription failed after retries",
                    {
                      chunkIndex: chunk.chunkIndex,
                      endSeconds: chunk.endSeconds,
                      errorDetails: serializeErrorDetails(error),
                      fileName: chunk.fileName,
                      startSeconds: chunk.startSeconds,
                    },
                  );
                  return buildFailedXaiFileSttResult({
                    attempts: XAI_FILE_STT_MAX_ATTEMPTS,
                    elapsedMs: Date.now() - chunkStartedAt,
                    error,
                  });
                }),
              ),
            );

            const chunkResult = {
              media: {
                bytes: chunkBuffer.length,
                contentType: chunk.contentType,
                fileName: chunk.fileName,
              },
              chunkIndex: chunk.chunkIndex,
              startSeconds: chunk.startSeconds,
              xai,
            };
            if (typeof onChunkTranscription === "function") {
              // Speakers are only reconciled across chunks at the end.
              yield* attempt(() =>
                onChunkTranscription({
                  chunkIndex: chunk.chunkIndex,
                  endMs: chunk.endSeconds * 1000,
                  response: xai.response,
                  segments: mapMergedXaiWordsToTranscriptionSegments(
                    mergeChunkedXaiResponses({
                      chunkResults: [chunkResult],
                      localToGlobalSpeakerId: {},
                    }).words,
                  ),
                  startMs: chunk.startSeconds * 1000,
                }),
              );
            }
            return chunkResult;
          }),
        { concurrency: Math.max(1, chunkConcurrency) },
      );
      if (diarize && typeof onSpeakerReconciliationStart === "function") {
        onSpeakerReconciliationStart();
      }
      const rankedChunks = rankChunkSpeakers({
        chunkResults,
        minSpeakerRatio,
        minSpeakerSeconds,
      });
      const reconciliationPlan = buildRankReconciliationTests(rankedChunks);
      const reconciliationTests = [];

      for (const test of reconciliationPlan.tests) {
        const sampleAudio =
          yield* createSyntheticSpeakerSampleAudioFromVideoChunks({
            audioBitrate,
            mediaChunks,
            refs: test.refs,
            requestId,
            sampleSeconds,
            tempDir,
          });

        if (!sampleAudio) {
          reconciliationTests.push({
            ...test,
            result: {
              sameSpeaker: false,
              skipped: true,
            },
          });
          continue;
        }

        const sampleBuffer = yield* attempt((signal) =>
          readFile(sampleAudio.path, { signal }),
        );
        const outcome = yield* Effect.result(
          transcribeAudioFileWithXaiRetry({
            audioBuffer: sampleBuffer,
            contentType: sampleAudio.contentType,
            diarize,
            fileName: sampleAudio.fileName,
            language,
            requestId,
            retryDetails: {
              reconciliationRank: test.rank,
              sampleBytes: sampleBuffer.length,
            },
            xaiApiKey,
          }),
        );
        if (Result.isFailure(outcome)) {
          reconciliationTests.push({
            ...test,
            result: {
              sameSpeaker: false,
              skipped: true,
            },
            sampleAudio: {
              bytes: sampleBuffer.length,
              selectedWindows: sampleAudio.selectedWindows,
            },
            xai: buildFailedXaiFileSttResult({
              attempts: XAI_FILE_STT_MAX_ATTEMPTS,
              error: outcome.failure,
            }),
          });
          continue;
        }
        const xai = outcome.success;

        reconciliationTests.push({
          ...test,
          result: summarizeSyntheticDiarization({
            response: xai.response,
            threshold: reconciliationThreshold,
          }),
          sampleAudio: {
            bytes: sampleBuffer.length,
            selectedWindows: sampleAudio.selectedWindows,
          },
          xai: {
            elapsedMs: xai.elapsedMs,
            ok: xai.ok,
            responseContentType: xai.responseContentType,
            responseTextLength: xai.responseTextLength,
            status: xai.status,
            summary: xai.summary,
          },
        });
      }

      const speakerMapping = buildGlobalSpeakerMapping({
        meaningfulSpeakerCount: reconciliationPlan.meaningfulSpeakerCount,
        rankedChunks,
        reconciliationTests,
      });
      const merged = mergeChunkedXaiResponses({
        chunkResults,
        localToGlobalSpeakerId: speakerMapping.localToGlobalSpeakerId,
      });

      return {
        sourceMedia: {
          chunkCount: mediaChunks.length,
          contentType: "video/mp4",
          failedChunkCount: chunkResults.filter(
            (chunk) => chunk.xai?.ok !== true,
          ).length,
          successfulChunkCount: chunkResults.filter(
            (chunk) => chunk.xai?.ok === true,
          ).length,
          uploadBytes: chunkResults.reduce(
            (total, chunk) => total + (chunk.media?.bytes ?? 0),
            0,
          ),
        },
        chunks: chunkResults,
        elapsedMs: Date.now() - startedAt,
        merged,
        reconciliation: {
          ...speakerMapping,
          rankedChunks,
          tests: reconciliationTests,
        },
        request: {
          chunkConcurrency,
          chunkDurationSeconds:
            chunkDurationSeconds ?? XAI_FILE_STT_DEFAULT_CHUNK_DURATION_SECONDS,
          language:
            typeof language === "string" && language.trim().length > 0
              ? language.trim()
              : null,
          minSpeakerRatio,
          minSpeakerSeconds,
          reconciliationThreshold,
          sampleSeconds,
          sourceUrl: mediaUrl,
        },
      };
    }),
  );
}
