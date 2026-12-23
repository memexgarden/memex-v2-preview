import type { TwitterVideoTranscriptGroup } from "@app/common/features/core/utils/social-media/twitter-video-transcripts";
import type { TranscriptSegment } from "@app/common/features/youtube/types";
import { clusterTranscript } from "@app/common/features/core/utils/social-media/cluster-transcript";

const CHAPTER_EXTRACTION_MIN_DURATION_SECONDS = 8 * 60;
const CHAPTER_EXTRACTION_MAX_DURATION_SECONDS = 12 * 60;
const CHAPTER_EXTRACTION_OVERLAP_SECONDS = 90;
const CHAPTER_PROMPT_BLOCK_MIN_DURATION_SECONDS = 25;
const CHAPTER_PROMPT_BLOCK_MAX_DURATION_SECONDS = 40;

type ChapterPromptWindow = {
  videoIndex: number;
  coreStart: number;
  coreEnd: number;
  analysisStart: number;
  analysisEnd: number;
  text: string;
};

export function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function normalizeTranscriptSegmentsForClustering(
  segments: TwitterVideoTranscriptGroup["segments"],
): TranscriptSegment[] {
  const sortedSegments = segments
    .map((segment) => ({
      ...segment,
      text: normalizeWhitespace(segment.text),
      offset: Number(segment.offset ?? segment.start) || 0,
      start: Number(segment.start ?? segment.offset) || 0,
      duration: Number(segment.duration) || 0,
    }))
    .filter((segment) => segment.text.length > 0)
    .sort((first, second) => first.offset - second.offset);

  return sortedSegments.map((segment, index) => {
    const nextSegment = sortedSegments[index + 1];
    const wallClockDuration =
      nextSegment && nextSegment.offset > segment.offset
        ? nextSegment.offset - segment.offset
        : segment.duration;

    return {
      ...segment,
      duration: Math.max(0, wallClockDuration),
    };
  });
}

function buildPromptTextForRange(params: {
  segments: TranscriptSegment[];
  start: number;
  end: number;
}): string {
  return clusterTranscript({
    transcript: params.segments,
    minDuration: CHAPTER_PROMPT_BLOCK_MIN_DURATION_SECONDS,
    maxDuration: CHAPTER_PROMPT_BLOCK_MAX_DURATION_SECONDS,
    startTime: params.start,
    endTime: params.end,
  })
    .map(
      (segment) =>
        `[${Math.max(0, Math.floor(segment.offset))}] ${normalizeWhitespace(
          segment.text,
        )}`,
    )
    .join("\n");
}

export function buildChapterAnalysisWindows(
  groups: TwitterVideoTranscriptGroup[],
): ChapterPromptWindow[] {
  return groups.flatMap((group) => {
    const segments = normalizeTranscriptSegmentsForClustering(group.segments);
    if (!segments.length) {
      return [];
    }

    const coreWindows = clusterTranscript({
      transcript: segments,
      minDuration: CHAPTER_EXTRACTION_MIN_DURATION_SECONDS,
      maxDuration: CHAPTER_EXTRACTION_MAX_DURATION_SECONDS,
    });

    return coreWindows
      .map((window, index) => {
        const coreStart = Math.max(0, Math.floor(window.offset));
        const coreEnd = Math.max(
          coreStart,
          Math.floor(window.offset + window.duration),
        );
        const analysisStart =
          index === 0
            ? coreStart
            : Math.max(0, coreStart - CHAPTER_EXTRACTION_OVERLAP_SECONDS);
        const analysisEnd =
          index === coreWindows.length - 1
            ? coreEnd
            : coreEnd + CHAPTER_EXTRACTION_OVERLAP_SECONDS;
        const text = buildPromptTextForRange({
          segments,
          start: analysisStart,
          end: analysisEnd,
        });

        return {
          videoIndex: group.videoIndex,
          coreStart,
          coreEnd,
          analysisStart,
          analysisEnd,
          text,
        };
      })
      .filter((window) => window.text.trim().length > 0);
  });
}

export function formatChapterAnalysisWindow(
  window: ChapterPromptWindow,
): string {
  return [
    `Video ${window.videoIndex + 1}`,
    `Core interval: ${window.coreStart}-${window.coreEnd}`,
    `Analysis interval with overlap: ${window.analysisStart}-${window.analysisEnd}`,
    window.text,
  ].join("\n");
}
