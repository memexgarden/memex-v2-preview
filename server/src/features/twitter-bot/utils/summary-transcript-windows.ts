import type { TwitterVideoTranscriptGroup } from "@app/common/features/core/utils/social-media/twitter-video-transcripts";
import type { TranscriptSegment } from "@app/common/features/youtube/types";
import { clusterTranscript } from "@app/common/features/core/utils/social-media/cluster-transcript";

export const SUMMARY_EXTRACTION_BLOCK_MIN_DURATION_SECONDS = 105;
export const SUMMARY_EXTRACTION_BLOCK_MAX_DURATION_SECONDS = 120;

const LEGACY_SUMMARY_TRANSCRIPT_BLOCK_MIN_DURATION_SECONDS = 25;
const LEGACY_SUMMARY_TRANSCRIPT_BLOCK_MAX_DURATION_SECONDS = 40;

type TranscriptPromptWindow = {
  videoIndex: number;
  offset: number;
  end?: number;
  chapterTitle?: string;
  text: string;
};

type SourceTweetChapterMarker = {
  start: number;
  title: string;
};

export function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

export function formatTimestamp(seconds: number): string {
  const totalSeconds = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const remainingSeconds = totalSeconds % 60;

  if (hours > 0) {
    return `${hours.toString().padStart(2, "0")}:${minutes
      .toString()
      .padStart(2, "0")}:${remainingSeconds.toString().padStart(2, "0")}`;
  }

  return `${minutes.toString().padStart(2, "0")}:${remainingSeconds
    .toString()
    .padStart(2, "0")}`;
}

export function normalizeLanguage(language: string | null | undefined): string {
  const normalized = language?.trim().toLowerCase().replace(/_/g, "-") ?? "";
  return normalized || "en";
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
  end?: number;
}): string {
  const rangeSegments = params.segments.filter((segment) => {
    const offset = Number(segment.offset ?? segment.start) || 0;
    return (
      offset >= params.start && (params.end == null || offset < params.end)
    );
  });

  return clusterTranscript({
    transcript: rangeSegments,
    minDuration: LEGACY_SUMMARY_TRANSCRIPT_BLOCK_MIN_DURATION_SECONDS,
    maxDuration: LEGACY_SUMMARY_TRANSCRIPT_BLOCK_MAX_DURATION_SECONDS,
  })
    .map(
      (segment) =>
        `[${Math.max(0, Math.floor(segment.offset))}] ${normalizeWhitespace(
          segment.text,
        )}`,
    )
    .join("\n");
}

export function buildTranscriptWindows(
  groups: TwitterVideoTranscriptGroup[],
  options: {
    minDuration: number;
    maxDuration: number;
  },
): TranscriptPromptWindow[] {
  return groups.flatMap((group) =>
    clusterTranscript({
      transcript: normalizeTranscriptSegmentsForClustering(group.segments),
      minDuration: options.minDuration,
      maxDuration: options.maxDuration,
    }).map((segment) => ({
      videoIndex: group.videoIndex,
      offset: Math.max(0, Math.floor(segment.offset)),
      text: normalizeWhitespace(segment.text),
    })),
  );
}

function parseChapterTimestamp(value: string): number {
  const parts = value.split(":").map((part) => Number.parseInt(part, 10));
  if (
    parts.length < 2 ||
    parts.length > 3 ||
    parts.some((part) => !Number.isFinite(part) || part < 0)
  ) {
    return -1;
  }

  const [first, second, third] = parts;
  if (parts.length === 2) {
    if (second == null || second > 59) {
      return -1;
    }

    return first * 60 + second;
  }

  if (second == null || third == null || second > 59 || third > 59) {
    return -1;
  }

  return first * 3600 + second * 60 + third;
}

function parseSourceTweetChapterMarkers(
  sourceTweetText: string | null | undefined,
): SourceTweetChapterMarker[] {
  const lines = (sourceTweetText ?? "").split(/\r?\n/);
  const markers = lines
    .map((line): SourceTweetChapterMarker | null => {
      const match = line.match(
        /^\s*(?:[-*•]\s*)?((?:\d{1,2}:)?\d{1,2}:\d{2})\s+(.+?)\s*$/,
      );
      if (!match?.[1] || !match[2]) {
        return null;
      }

      const start = parseChapterTimestamp(match[1]);
      const title = normalizeWhitespace(match[2]);
      if (start < 0 || !title) {
        return null;
      }

      return {
        start,
        title,
      };
    })
    .filter((marker): marker is SourceTweetChapterMarker => marker != null)
    .sort((first, second) => first.start - second.start);

  return markers.filter(
    (marker, index) =>
      index === 0 || marker.start > (markers[index - 1]?.start ?? -1),
  );
}

export function buildChapterGuidedTranscriptWindows(params: {
  groups: TwitterVideoTranscriptGroup[];
  sourceTweetText?: string | null;
}): TranscriptPromptWindow[] {
  if (params.groups.length !== 1) {
    return [];
  }

  const markers = parseSourceTweetChapterMarkers(params.sourceTweetText);
  if (markers.length < 2) {
    return [];
  }

  const group = params.groups[0];
  if (!group) {
    return [];
  }

  const segments = normalizeTranscriptSegmentsForClustering(group.segments);
  if (!segments.length) {
    return [];
  }

  return markers
    .map((marker, index): TranscriptPromptWindow | null => {
      const nextMarker = markers[index + 1];
      const text = buildPromptTextForRange({
        segments,
        start: marker.start,
        end: nextMarker?.start,
      }).trim();
      if (!text) {
        return null;
      }

      return {
        videoIndex: group.videoIndex,
        offset: marker.start,
        end: nextMarker?.start,
        chapterTitle: marker.title,
        text,
      };
    })
    .filter((window): window is TranscriptPromptWindow => window != null);
}

export function formatTranscriptWindows(
  windows: TranscriptPromptWindow[],
): string {
  let previousVideoIndex: number | null = null;
  const lines: string[] = [];

  for (const window of windows) {
    if (previousVideoIndex !== window.videoIndex) {
      if (lines.length > 0) {
        lines.push("");
      }
      lines.push(`Video ${window.videoIndex + 1}`);
      previousVideoIndex = window.videoIndex;
    }

    if (window.chapterTitle) {
      lines.push(
        `Topic guide: ${window.chapterTitle} (${formatTimestamp(
          window.offset,
        )}${window.end != null ? `-${formatTimestamp(window.end)}` : ""})`,
      );
    }

    if (window.chapterTitle) {
      lines.push(window.text);
    } else {
      lines.push(`[${window.offset}] ${window.text}`);
    }
  }

  return lines.join("\n");
}

export function buildLegacyTranscriptPrompt(
  groups: TwitterVideoTranscriptGroup[],
): string {
  return formatTranscriptWindows(
    buildTranscriptWindows(groups, {
      minDuration: LEGACY_SUMMARY_TRANSCRIPT_BLOCK_MIN_DURATION_SECONDS,
      maxDuration: LEGACY_SUMMARY_TRANSCRIPT_BLOCK_MAX_DURATION_SECONDS,
    }),
  );
}

export function buildSourceTweetContext(params: {
  groups: TwitterVideoTranscriptGroup[];
  sourceTweetAuthorName?: string | null;
  sourceTweetText?: string | null;
}): string {
  const sourceTweetAuthorName = normalizeWhitespace(
    params.sourceTweetAuthorName ?? "",
  );
  const sourceTweetText = normalizeWhitespace(params.sourceTweetText ?? "");
  const mediaDescription =
    params.groups.length === 1
      ? "1 attached video"
      : `${params.groups.length} attached videos`;

  return [
    `Replied-to tweet display name: ${sourceTweetAuthorName || "Unknown"}`,
    `Replied-to tweet content: ${
      sourceTweetText || "[No tweet text available]"
    }`,
    `Attached media: ${mediaDescription}`,
  ].join("\n");
}
