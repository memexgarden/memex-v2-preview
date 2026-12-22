import type { TranscriptSegment } from "@app/common/features/youtube/types";
import { buildYoutubeSelectorChunkSpecs } from "./selector-chunks";
import type { SelectorChunkSpec } from "../../types";
import { toMediaItemKey } from "./canonical-chunk-seeds";

const TRANSCRIPT_CHUNK_MAX_CHARS = 3000;

const SHORT_TRAILING_TRANSCRIPT_CHUNK_CHARS = Math.floor(
  TRANSCRIPT_CHUNK_MAX_CHARS / 2,
);

export function buildVideoTranscriptSelectorChunkSpecs<
  Group extends {
    language: string;
    segments: TranscriptSegment[];
    videoIndex: number;
  },
>(groups: Group[]): SelectorChunkSpec[] {
  return groups.flatMap((group) => {
    const hasSpeakerIds = group.segments.some((segment) =>
      getTranscriptSegmentSpeakerId(segment),
    );
    if (!hasSpeakerIds) {
      return buildYoutubeSelectorChunkSpecs({
        transcript: group.segments,
        itemKey: toMediaItemKey(group.videoIndex),
      }).map((chunk) => ({
        ...chunk,
        metadata: {
          media_index: group.videoIndex,
          language: group.language,
        },
      }));
    }

    const runs: Array<{
      speakerId?: string;
      segments: TranscriptSegment[];
    }> = [];
    for (const segment of group.segments) {
      const speakerId = getTranscriptSegmentSpeakerId(segment);
      const currentRun = runs[runs.length - 1];
      if (currentRun && currentRun.speakerId === speakerId) {
        currentRun.segments.push(segment);
      } else {
        runs.push({ speakerId, segments: [segment] });
      }
    }

    let nextIndex = 0;
    return runs.flatMap((run) => {
      const runChunks = mergeShortTrailingTranscriptChunk(
        buildYoutubeSelectorChunkSpecs({
          // Speaker-aware transcripts must keep speaker turns as hard
          // chunking boundaries, even when a turn is shorter than the
          // transcript clusterer's preferred minimum duration.
          transcript: run.segments,
          itemKey: toMediaItemKey(group.videoIndex),
        }),
      );

      return runChunks.map((chunk) => ({
        ...chunk,
        index: nextIndex++,
        metadata: {
          media_index: group.videoIndex,
          language: group.language,
          ...(run.speakerId
            ? {
                speaker_id: normalizeSpeakerIdForMetadata(run.speakerId),
              }
            : {}),
        },
      }));
    });
  });
}

function mergeShortTrailingTranscriptChunk(
  chunks: SelectorChunkSpec[],
): SelectorChunkSpec[] {
  if (chunks.length < 2) {
    return chunks;
  }

  const trailingChunk = chunks[chunks.length - 1];
  const trailingText = trailingChunk.text.trim();
  if (
    trailingText.length === 0 ||
    trailingText.length >= SHORT_TRAILING_TRANSCRIPT_CHUNK_CHARS
  ) {
    return chunks;
  }

  const previousChunk = chunks[chunks.length - 2];
  const mergedPreviousChunk: SelectorChunkSpec = {
    ...previousChunk,
    text: `${previousChunk.text.trim()} ${trailingText}`.trim(),
    endTime: trailingChunk.endTime ?? previousChunk.endTime,
  };

  return [...chunks.slice(0, -2), mergedPreviousChunk];
}

function getTranscriptSegmentSpeakerId(
  segment: TranscriptSegment,
): string | undefined {
  const rawSpeakerId = (segment as { speakerId?: unknown }).speakerId;
  if (typeof rawSpeakerId === "string" && rawSpeakerId.trim().length > 0) {
    return rawSpeakerId.trim();
  }
  if (typeof rawSpeakerId === "number" && Number.isFinite(rawSpeakerId)) {
    return String(rawSpeakerId);
  }
  return undefined;
}

function normalizeSpeakerIdForMetadata(speakerId: string): string | number {
  const trimmedSpeakerId = speakerId.trim();
  if (/^\d+$/.test(trimmedSpeakerId)) {
    return Number(trimmedSpeakerId);
  }
  return trimmedSpeakerId;
}
