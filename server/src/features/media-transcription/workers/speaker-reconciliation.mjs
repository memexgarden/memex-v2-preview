import { Effect } from "effect";
import { readFile } from "node:fs/promises";
import { transcribeAudioFileWithXaiRetry } from "./xai-file-transcription.mjs";
import { transcribeWithElevenLabs } from "./elevenlabs-transcription.mjs";
import { createSyntheticSpeakerSampleAudioFromVideoChunks } from "./speaker-samples.mjs";
import {
  rankChunkSpeakers,
  summarizeSyntheticDiarization,
} from "./speaker-ranking.mjs";
import {
  XAI_FILE_STT_DEFAULT_CHUNK_CONCURRENCY,
  XAI_FILE_STT_DEFAULT_CHUNK_DURATION_SECONDS,
  XAI_FILE_STT_DEFAULT_RECONCILIATION_THRESHOLD,
  XAI_FILE_STT_DEFAULT_SAMPLE_SECONDS,
} from "./worker-config.mjs";
import {
  assembleRemoteAudioFiles,
  splitAudioFileForXaiChunks,
} from "./recording-audio-files.mjs";
import {
  mapMergedXaiWordsToTranscriptionSegments,
  mergeChunkedDiarizedResponses,
} from "./diarized-segments.mjs";
import { isLikelyHlsUrl } from "./hls-media-playlist.mjs";
import { attempt, withTempDir } from "./worker-effects.mjs";
import { splitMp4UrlForXaiChunks } from "./xai-media-chunks.mjs";

function transcribeDiarizedAudioFileWithProvider({
  audioPath,
  contentType,
  elevenLabsApiKey,
  fileName,
  language,
  provider,
  requestId,
  retryDetails,
}) {
  return Effect.gen(function* () {
    const audioBuffer = yield* attempt((signal) =>
      readFile(audioPath, { signal }),
    );
    if (provider === "xai") {
      const xaiApiKey = process.env.XAI_API_KEY?.trim() ?? "";
      if (!xaiApiKey) {
        return yield* Effect.fail(
          new Error("Missing XAI_API_KEY configuration"),
        );
      }
      const xai = yield* transcribeAudioFileWithXaiRetry({
        audioBuffer,
        preserveSourceEncoding: true,
        contentType,
        diarize: true,
        fileName,
        language,
        requestId,
        retryDetails,
        xaiApiKey,
      });
      if (!xai.ok) {
        return yield* Effect.fail(
          new Error(`xAI speech-to-text returned HTTP ${xai.status}`),
        );
      }
      return xai.response;
    }

    if (provider === "elevenlabs") {
      if (!elevenLabsApiKey) {
        return yield* Effect.fail(
          new Error("Missing ELEVENLABS_API_KEY configuration"),
        );
      }
      return yield* transcribeWithElevenLabs({
        diarize: true,
        preserveSourceEncoding: true,
        elevenLabsApiKey,
        file: new File([audioBuffer], fileName, { type: contentType }),
        language,
        requestId,
      });
    }

    return yield* Effect.fail(
      new Error(
        `Unsupported speaker identification transcription provider ${provider}`,
      ),
    );
  });
}

function reconcileChunkSpeakersWithProvider({
  audioBitrate,
  elevenLabsApiKey,
  initialRegistry = [],
  mediaChunks,
  provider,
  rankedChunks,
  reconciliationThreshold,
  requestId,
  sampleSeconds,
  tempDir,
}) {
  return Effect.gen(function* () {
    const localToGlobalSpeakerId = {};
    const registry = initialRegistry.map((entry) => ({ ...entry }));
    const tests = [];
    let nextGlobalSpeakerId = 1;
    const usedGlobalSpeakerIds = new Set(
      registry.map((entry) => entry.globalSpeakerId),
    );

    const allocateGlobalSpeakerId = () => {
      while (usedGlobalSpeakerIds.has(String(nextGlobalSpeakerId))) {
        nextGlobalSpeakerId += 1;
      }
      const globalSpeakerId = String(nextGlobalSpeakerId);
      usedGlobalSpeakerIds.add(globalSpeakerId);
      nextGlobalSpeakerId += 1;
      return globalSpeakerId;
    };

    for (const chunk of rankedChunks) {
      const usedGlobalSpeakerIdsInChunk = new Set();

      for (const localSpeaker of chunk.speakers) {
        const localKey = `${chunk.chunkIndex}:${localSpeaker.speaker}`;
        const localRef = {
          chunkIndex: chunk.chunkIndex,
          chunkStartSeconds: chunk.chunkStartSeconds,
          rank: localSpeaker.rank,
          sampleWindow: localSpeaker.sampleWindow,
          speaker: localSpeaker.speaker,
          speakingSeconds: localSpeaker.speakingSeconds,
        };
        const candidates = registry
          .filter(
            (entry) => !usedGlobalSpeakerIdsInChunk.has(entry.globalSpeakerId),
          )
          .sort(
            (left, right) =>
              Math.abs(left.rank - localSpeaker.rank) -
                Math.abs(right.rank - localSpeaker.rank) ||
              right.speakingSeconds - left.speakingSeconds,
          );

        let matchedEntry = null;
        for (const candidate of candidates) {
          const sampleAudio =
            yield* createSyntheticSpeakerSampleAudioFromVideoChunks({
              audioBitrate,
              mediaChunks,
              refs: [candidate.ref, localRef],
              requestId,
              sampleSeconds,
              tempDir,
            });
          if (!sampleAudio) {
            tests.push({
              chunkIndex: chunk.chunkIndex,
              globalSpeakerId: candidate.globalSpeakerId,
              localSpeaker: localSpeaker.speaker,
              result: { sameSpeaker: false, skipped: true },
            });
            continue;
          }

          const response = yield* transcribeDiarizedAudioFileWithProvider({
            audioPath: sampleAudio.path,
            contentType: sampleAudio.contentType,
            elevenLabsApiKey,
            fileName: sampleAudio.fileName,
            language: null,
            provider,
            requestId,
            retryDetails: {
              chunkIndex: chunk.chunkIndex,
              globalSpeakerId: candidate.globalSpeakerId,
              localSpeaker: localSpeaker.speaker,
            },
          });
          const result = summarizeSyntheticDiarization({
            response,
            threshold: reconciliationThreshold,
          });
          tests.push({
            chunkIndex: chunk.chunkIndex,
            globalSpeakerId: candidate.globalSpeakerId,
            localSpeaker: localSpeaker.speaker,
            result,
            selectedWindows: sampleAudio.selectedWindows,
          });
          if (result.sameSpeaker) {
            matchedEntry = candidate;
            break;
          }
        }

        if (!matchedEntry) {
          matchedEntry = {
            globalSpeakerId: allocateGlobalSpeakerId(),
            rank: localSpeaker.rank,
            ref: localRef,
            speakingSeconds: localSpeaker.speakingSeconds,
          };
          registry.push(matchedEntry);
        } else if (
          localSpeaker.speakingSeconds > matchedEntry.speakingSeconds
        ) {
          matchedEntry.rank = localSpeaker.rank;
          matchedEntry.ref = localRef;
          matchedEntry.speakingSeconds = localSpeaker.speakingSeconds;
        }

        usedGlobalSpeakerIdsInChunk.add(matchedEntry.globalSpeakerId);
        localToGlobalSpeakerId[localKey] = matchedEntry.globalSpeakerId;
      }
    }

    return {
      assignments: registry.map((entry) => ({
        globalSpeakerId: entry.globalSpeakerId,
        exemplar: entry.ref,
        rank: entry.rank,
        speakingSeconds: entry.speakingSeconds,
      })),
      localToGlobalSpeakerId,
      status:
        tests.length > 0 ? "candidate_matching_completed" : "single_chunk",
      tests,
    };
  });
}

function splitRecording({
  audioBitrate,
  chunkDurationSeconds,
  mediaUrl,
  requestId,
  tempDir,
}) {
  return Effect.gen(function* () {
    if (isLikelyHlsUrl(mediaUrl)) {
      return yield* splitMp4UrlForXaiChunks({
        chunkDurationSeconds,
        mediaUrl,
        requestId,
        tempDir,
      });
    }

    const assembledAudio = yield* assembleRemoteAudioFiles({
      audioBitrate,
      mediaUrls: [mediaUrl],
      requestId,
      tempDir,
    });
    return yield* splitAudioFileForXaiChunks({
      audioPath: assembledAudio.assembledAudioPath,
      contentType: assembledAudio.contentType,
      chunkDurationSeconds,
      extension: assembledAudio.extension,
      requestId,
      tempDir,
    });
  });
}

export function transcribeMediaUrlWithSpeakerReconciliation({
  audioBitrate = "64k",
  chunkConcurrency = XAI_FILE_STT_DEFAULT_CHUNK_CONCURRENCY,
  chunkDurationSeconds = XAI_FILE_STT_DEFAULT_CHUNK_DURATION_SECONDS,
  language = null,
  elevenLabsApiKey,
  mediaUrl,
  onChunkPlan = null,
  onChunkTranscription = null,
  onSpeakerReconciliationStart = null,
  provider,
  reconciliationThreshold = XAI_FILE_STT_DEFAULT_RECONCILIATION_THRESHOLD,
  requestId,
  sampleSeconds = XAI_FILE_STT_DEFAULT_SAMPLE_SECONDS,
}) {
  return withTempDir("speaker-id-recording-", (tempDir) =>
    Effect.gen(function* () {
      const mediaChunks = yield* splitRecording({
        audioBitrate,
        chunkDurationSeconds,
        mediaUrl,
        requestId,
        tempDir,
      });
      if (typeof onChunkPlan === "function") {
        onChunkPlan({ chunkCount: mediaChunks.length });
      }
      const chunkResults = yield* Effect.forEach(
        mediaChunks,
        (chunk) =>
          Effect.gen(function* () {
            const chunkResult = {
              chunkIndex: chunk.chunkIndex,
              startSeconds: chunk.startSeconds,
              transcription: yield* transcribeDiarizedAudioFileWithProvider({
                audioPath: chunk.path,
                contentType: chunk.contentType,
                elevenLabsApiKey,
                fileName: chunk.fileName,
                language,
                provider,
                requestId,
                retryDetails: {
                  chunkIndex: chunk.chunkIndex,
                  startSeconds: chunk.startSeconds,
                },
              }),
            };
            if (typeof onChunkTranscription === "function") {
              // Speakers are only reconciled across chunks at the end.
              const nextChunk = mediaChunks[chunk.chunkIndex + 1];
              yield* attempt(() =>
                onChunkTranscription({
                  chunkIndex: chunk.chunkIndex,
                  endMs: nextChunk ? nextChunk.startSeconds * 1000 : null,
                  response: chunkResult.transcription,
                  segments: mapMergedXaiWordsToTranscriptionSegments(
                    mergeChunkedDiarizedResponses({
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
      if (typeof onSpeakerReconciliationStart === "function") {
        onSpeakerReconciliationStart();
      }
      const rankedChunks = rankChunkSpeakers({
        chunkResults,
        minSpeakerRatio: 0,
        minSpeakerSeconds: 0,
      });
      const reconciliation = yield* reconcileChunkSpeakersWithProvider({
        audioBitrate,
        elevenLabsApiKey,
        mediaChunks,
        provider,
        rankedChunks,
        reconciliationThreshold,
        requestId,
        sampleSeconds,
        tempDir,
      });
      const merged = mergeChunkedDiarizedResponses({
        chunkResults,
        localToGlobalSpeakerId: reconciliation.localToGlobalSpeakerId,
      });
      const languageCode = chunkResults
        .map(
          (chunk) =>
            chunk.transcription?.transcription_info?.language ??
            chunk.transcription?.language,
        )
        .find((value) => typeof value === "string" && value.trim().length > 0);

      return {
        text: merged.text,
        segments: mapMergedXaiWordsToTranscriptionSegments(merged.words),
        transcription_info: {
          duration: merged.duration,
          ...(languageCode ? { language: languageCode } : {}),
        },
        reconciliation,
      };
    }),
  );
}
