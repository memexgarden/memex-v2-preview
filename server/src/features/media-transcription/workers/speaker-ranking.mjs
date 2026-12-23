import { isRecord } from "./request-values.mjs";
import {
  XAI_FILE_STT_DEFAULT_MIN_SPEAKER_RATIO,
  XAI_FILE_STT_DEFAULT_MIN_SPEAKER_SECONDS,
  XAI_FILE_STT_DEFAULT_RECONCILIATION_THRESHOLD,
} from "./worker-config.mjs";

export function normalizeXaiSpeechToTextWords(response) {
  const words = Array.isArray(response?.words)
    ? response.words
    : Array.isArray(response?._diarizationWords)
      ? response._diarizationWords
      : Array.isArray(response?.segments)
        ? response.segments
        : [];

  return words
    .filter((word) => isRecord(word))
    .map((word) => {
      const start = Number(word.start);
      const end = Number(word.end);
      const text = typeof word.text === "string" ? word.text : "";
      if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) {
        return null;
      }

      return {
        end,
        speaker:
          word.speaker == null && word.speakerId == null
            ? null
            : String(word.speaker ?? word.speakerId),
        start,
        text,
      };
    })
    .filter(Boolean);
}

function collectSpeakerRuns(words, speaker, maxGapSeconds = 1.5) {
  const sortedWords = words
    .filter((word) => word.speaker != null)
    .sort((left, right) => left.start - right.start);
  const runs = [];
  let currentRun = null;

  for (const word of sortedWords) {
    if (word.speaker !== speaker) {
      if (currentRun) {
        runs.push(currentRun);
        currentRun = null;
      }
      continue;
    }

    if (currentRun == null || word.start - currentRun.end > maxGapSeconds) {
      if (currentRun) {
        runs.push(currentRun);
      }
      currentRun = {
        end: word.end,
        start: word.start,
        text: word.text,
        wordCount: 1,
      };
      continue;
    }

    currentRun.end = Math.max(currentRun.end, word.end);
    currentRun.wordCount += 1;
    currentRun.text = `${currentRun.text} ${word.text}`.trim();
  }

  if (currentRun) {
    runs.push(currentRun);
  }

  return runs;
}

export function rankChunkSpeakers({
  chunkResults,
  minSpeakerRatio = XAI_FILE_STT_DEFAULT_MIN_SPEAKER_RATIO,
  minSpeakerSeconds = XAI_FILE_STT_DEFAULT_MIN_SPEAKER_SECONDS,
}) {
  return chunkResults.map((chunk) => {
    const words = normalizeXaiSpeechToTextWords(
      chunk.transcription ?? chunk.xai?.response,
    );
    const statsBySpeaker = new Map();

    for (const word of words) {
      if (word.speaker == null) {
        continue;
      }

      const durationSeconds = Math.max(0, word.end - word.start);
      const existing = statsBySpeaker.get(word.speaker) ?? {
        chunkIndex: chunk.chunkIndex,
        chunkStartSeconds: chunk.startSeconds,
        eligible: false,
        rank: null,
        sampleWindow: null,
        speaker: word.speaker,
        speakingSeconds: 0,
        speakingRatio: 0,
        wordCount: 0,
      };
      existing.speakingSeconds += durationSeconds;
      existing.wordCount += 1;
      statsBySpeaker.set(word.speaker, existing);
    }

    const totalSpeakingSeconds = Array.from(statsBySpeaker.values()).reduce(
      (total, stats) => total + stats.speakingSeconds,
      0,
    );
    const minimumSpeakingSeconds = Math.max(
      minSpeakerSeconds,
      totalSpeakingSeconds * minSpeakerRatio,
    );
    const speakers = Array.from(statsBySpeaker.values())
      .map((stats) => {
        const runs = collectSpeakerRuns(words, stats.speaker);
        const bestRun =
          runs.sort(
            (left, right) => right.end - right.start - (left.end - left.start),
          )[0] ?? null;

        return {
          ...stats,
          eligible: stats.speakingSeconds >= minimumSpeakingSeconds,
          sampleWindow: bestRun
            ? {
                durationSeconds: bestRun.end - bestRun.start,
                endSeconds: bestRun.end,
                startSeconds: bestRun.start,
                wordCount: bestRun.wordCount,
              }
            : null,
          speakingRatio:
            totalSpeakingSeconds > 0
              ? stats.speakingSeconds / totalSpeakingSeconds
              : 0,
        };
      })
      .sort((left, right) => {
        if (right.speakingSeconds !== left.speakingSeconds) {
          return right.speakingSeconds - left.speakingSeconds;
        }

        return left.speaker.localeCompare(right.speaker, undefined, {
          numeric: true,
        });
      })
      .map((stats, index) => ({
        ...stats,
        rank: index + 1,
      }));

    return {
      chunkIndex: chunk.chunkIndex,
      chunkStartSeconds: chunk.startSeconds,
      minimumSpeakingSeconds,
      speakers,
      totalSpeakingSeconds,
    };
  });
}

export function buildRankReconciliationTests(rankedChunks) {
  const meaningfulSpeakerCount = rankedChunks.reduce((maxCount, chunk) => {
    const count = chunk.speakers.filter((speaker) => speaker.eligible).length;
    return Math.max(maxCount, count);
  }, 0);

  if (meaningfulSpeakerCount <= 1 || rankedChunks.length <= 1) {
    return {
      meaningfulSpeakerCount,
      tests: [],
    };
  }

  const testCount = Math.max(0, meaningfulSpeakerCount - 1);
  const tests = [];

  for (let rank = 1; rank <= testCount; rank += 1) {
    const refs = rankedChunks
      .map((chunk) => {
        const speaker = chunk.speakers.find(
          (entry) => entry.eligible && entry.rank === rank,
        );
        return speaker
          ? {
              chunkIndex: chunk.chunkIndex,
              chunkStartSeconds: chunk.chunkStartSeconds,
              rank,
              sampleWindow: speaker.sampleWindow,
              speaker: speaker.speaker,
              speakingSeconds: speaker.speakingSeconds,
            }
          : null;
      })
      .filter(Boolean);

    if (refs.length >= 2) {
      tests.push({
        rank,
        refs,
      });
    }
  }

  return {
    meaningfulSpeakerCount,
    tests,
  };
}

export function summarizeSyntheticDiarization({
  response,
  threshold = XAI_FILE_STT_DEFAULT_RECONCILIATION_THRESHOLD,
}) {
  const words = normalizeXaiSpeechToTextWords(response);
  const countsBySpeaker = new Map();
  let wordsWithSpeaker = 0;

  for (const word of words) {
    if (word.speaker == null) {
      continue;
    }

    wordsWithSpeaker += 1;
    countsBySpeaker.set(
      word.speaker,
      (countsBySpeaker.get(word.speaker) ?? 0) + 1,
    );
  }

  const counts = Array.from(countsBySpeaker.entries())
    .map(([speaker, wordCount]) => ({
      speaker,
      wordCount,
      wordRatio: wordsWithSpeaker > 0 ? wordCount / wordsWithSpeaker : 0,
    }))
    .sort((left, right) => right.wordCount - left.wordCount);
  const dominant = counts[0] ?? null;

  return {
    counts,
    dominantSpeaker: dominant?.speaker ?? null,
    dominantWordRatio: dominant?.wordRatio ?? 0,
    sameSpeaker:
      wordsWithSpeaker > 0 && (dominant?.wordRatio ?? 0) >= threshold,
    threshold,
    wordCount: words.length,
    wordsWithSpeaker,
  };
}

export function buildGlobalSpeakerMapping({
  meaningfulSpeakerCount,
  rankedChunks,
  reconciliationTests,
}) {
  const assignments = [];
  const localToGlobalSpeakerId = {};
  let nextGlobalSpeakerId = 1;
  const successfulRanks = new Set(
    reconciliationTests
      .filter((test) => test.result?.sameSpeaker === true)
      .map((test) => test.rank),
  );
  const allTestedRanksSucceeded =
    reconciliationTests.length > 0 &&
    reconciliationTests.every((test) => test.result?.sameSpeaker === true);

  for (let rank = 1; rank <= meaningfulSpeakerCount; rank += 1) {
    const refs = rankedChunks
      .map((chunk) => {
        const hasEligibleSpeakers = chunk.speakers.some(
          (entry) => entry.eligible,
        );
        const speaker = chunk.speakers.find(
          (entry) =>
            entry.rank === rank && (entry.eligible || !hasEligibleSpeakers),
        );
        return speaker
          ? {
              chunkIndex: chunk.chunkIndex,
              rank,
              speaker: speaker.speaker,
            }
          : null;
      })
      .filter(Boolean);

    if (refs.length === 0) {
      continue;
    }

    const isDirectlyVerified = successfulRanks.has(rank);
    const isInferred =
      rank === meaningfulSpeakerCount && allTestedRanksSucceeded;
    const shouldMerge =
      meaningfulSpeakerCount <= 1 ||
      refs.length === 1 ||
      isDirectlyVerified ||
      isInferred;

    if (shouldMerge) {
      const globalSpeakerId = String(nextGlobalSpeakerId);
      nextGlobalSpeakerId += 1;
      for (const ref of refs) {
        localToGlobalSpeakerId[`${ref.chunkIndex}:${ref.speaker}`] =
          globalSpeakerId;
      }
      assignments.push({
        globalSpeakerId,
        inferred: isInferred && !isDirectlyVerified,
        localSpeakerRefs: refs,
        rank,
        verified: isDirectlyVerified,
      });
      continue;
    }

    for (const ref of refs) {
      const globalSpeakerId = String(nextGlobalSpeakerId);
      nextGlobalSpeakerId += 1;
      localToGlobalSpeakerId[`${ref.chunkIndex}:${ref.speaker}`] =
        globalSpeakerId;
      assignments.push({
        globalSpeakerId,
        inferred: false,
        localSpeakerRefs: [ref],
        rank,
        verified: false,
      });
    }
  }

  for (const chunk of rankedChunks) {
    for (const speaker of chunk.speakers) {
      const key = `${chunk.chunkIndex}:${speaker.speaker}`;
      if (localToGlobalSpeakerId[key]) {
        continue;
      }

      const globalSpeakerId = String(nextGlobalSpeakerId);
      nextGlobalSpeakerId += 1;
      localToGlobalSpeakerId[key] = globalSpeakerId;
      assignments.push({
        globalSpeakerId,
        inferred: false,
        localSpeakerRefs: [
          {
            chunkIndex: chunk.chunkIndex,
            rank: speaker.rank,
            speaker: speaker.speaker,
          },
        ],
        rank: speaker.rank,
        verified: false,
      });
    }
  }

  return {
    assignments,
    localToGlobalSpeakerId,
    status:
      meaningfulSpeakerCount <= 1
        ? "single_or_no_speaker"
        : allTestedRanksSucceeded
          ? "rank_mapping_verified"
          : "needs_more_tests",
  };
}
