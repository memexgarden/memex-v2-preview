import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { mapWithConcurrency } from "./map-with-concurrency.mjs";
import { join } from "node:path";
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

async function transcribeDiarizedAudioFileWithProvider({
  audioPath,
  contentType,
  elevenLabsApiKey,
  fileName,
  language,
  provider,
  requestId,
  retryDetails,
}) {
  const audioBuffer = await readFile(audioPath);
  if (provider === "xai") {
    const xaiApiKey = process.env.XAI_API_KEY?.trim() ?? "";
    if (!xaiApiKey) {
      throw new Error("Missing XAI_API_KEY configuration");
    }
    const xai = await transcribeAudioFileWithXaiRetry({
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
      throw new Error(`xAI speech-to-text returned HTTP ${xai.status}`);
    }
    return xai.response;
  }

  if (provider === "elevenlabs") {
    if (!elevenLabsApiKey) {
      throw new Error("Missing ELEVENLABS_API_KEY configuration");
    }
    return transcribeWithElevenLabs({
      diarize: true,
      preserveSourceEncoding: true,
      elevenLabsApiKey,
      file: new File([audioBuffer], fileName, { type: contentType }),
      language,
      requestId,
    });
  }

  throw new Error(
    `Unsupported speaker identification transcription provider ${provider}`,
  );
}

async function reconcileChunkSpeakersWithProvider({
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
          await createSyntheticSpeakerSampleAudioFromVideoChunks({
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

        const response = await transcribeDiarizedAudioFileWithProvider({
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
      } else if (localSpeaker.speakingSeconds > matchedEntry.speakingSeconds) {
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
    status: tests.length > 0 ? "candidate_matching_completed" : "single_chunk",
    tests,
  };
}

export async function transcribeMediaUrlsWithSpeakerReconciliation({
  audioBitrate = "64k",
  chunkConcurrency = XAI_FILE_STT_DEFAULT_CHUNK_CONCURRENCY,
  chunkDurationSeconds = XAI_FILE_STT_DEFAULT_CHUNK_DURATION_SECONDS,
  language = null,
  elevenLabsApiKey,
  mediaUrls,
  onChunkPlan = null,
  onChunkTranscription = null,
  onSpeakerReconciliationStart = null,
  provider,
  reconciliationThreshold = XAI_FILE_STT_DEFAULT_RECONCILIATION_THRESHOLD,
  requestId,
  sampleSeconds = XAI_FILE_STT_DEFAULT_SAMPLE_SECONDS,
}) {
  const tempDir = await mkdtemp(join(tmpdir(), "speaker-id-recording-"));

  try {
    const assembledAudio = await assembleRemoteAudioFiles({
      audioBitrate,
      mediaUrls,
      requestId,
      tempDir,
    });
    const mediaChunks = await splitAudioFileForXaiChunks({
      audioPath: assembledAudio.assembledAudioPath,
      contentType: assembledAudio.contentType,
      chunkDurationSeconds,
      extension: assembledAudio.extension,
      requestId,
      tempDir,
    });
    if (typeof onChunkPlan === "function") {
      onChunkPlan({ chunkCount: mediaChunks.length });
    }
    const chunkResults = await mapWithConcurrency(
      mediaChunks,
      chunkConcurrency,
      async (chunk) => {
        const chunkResult = {
          chunkIndex: chunk.chunkIndex,
          startSeconds: chunk.startSeconds,
          transcription: await transcribeDiarizedAudioFileWithProvider({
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
          await onChunkTranscription({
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
          });
        }
        return chunkResult;
      },
    );
    if (typeof onSpeakerReconciliationStart === "function") {
      onSpeakerReconciliationStart();
    }
    const rankedChunks = rankChunkSpeakers({
      chunkResults,
      minSpeakerRatio: 0,
      minSpeakerSeconds: 0,
    });
    const reconciliation = await reconcileChunkSpeakersWithProvider({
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
  } finally {
    await rm(tempDir, { force: true, recursive: true });
  }
}
