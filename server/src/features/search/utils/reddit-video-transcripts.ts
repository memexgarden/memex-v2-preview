import type {
  RedditContentEntity,
  SpeakerIdsMap,
  VideoMediaEntry,
} from "@app/common/features/page-interactions/types";
import type { TranscriptSegment } from "@app/common/features/youtube/types";
import {
  normalizeLocalizedTranscriptMap,
  selectPreferredLocalizedTranscriptValue,
} from "@app/common/features/core/utils/content/localized-metadata";
import { extractRedditVideoMediaEntries } from "@app/common/features/core/utils/social-media/reddit-media";

type TranscriptCarrier = Pick<VideoMediaEntry, "transcript">;

export type RedditVideoTranscriptGroup = {
  language: string;
  segments: TranscriptSegment[];
  videoIndex: number;
  speakerIds?: SpeakerIdsMap;
};

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return null;
}

function normalizeTranscriptLanguage(language: string): string {
  const normalized = language.trim().toLowerCase();
  if (!normalized) {
    return "en";
  }
  if (normalized === "english") {
    return "en";
  }
  return normalized;
}

function toTranscriptSegments(
  transcript: TranscriptCarrier["transcript"],
  requestedLanguage: string,
): { language: string; segments: TranscriptSegment[] } | null {
  const localized = normalizeLocalizedTranscriptMap(transcript, {
    defaultLanguage: requestedLanguage,
  });
  const selected = selectPreferredLocalizedTranscriptValue(
    localized,
    requestedLanguage,
  );
  if (!selected) {
    return null;
  }

  const segments = selected.value
    .map((segment) => {
      const offset = toFiniteNumber(segment.offset);
      const start = toFiniteNumber(
        (segment as { start?: unknown }).start ?? segment.offset,
      );
      const duration = toFiniteNumber(segment.duration);

      return {
        text: segment.text,
        start: start ?? offset ?? 0,
        offset: offset ?? start ?? 0,
        duration: duration ?? 0,
        ...(segment.speakerId ? { speakerId: segment.speakerId } : {}),
      } satisfies TranscriptSegment;
    })
    .filter((segment) => segment.text.trim().length > 0);

  if (!segments.length) {
    return null;
  }

  return {
    language: normalizeTranscriptLanguage(selected.language),
    segments,
    ...(localized.speakerIds ? { speakerIds: localized.speakerIds } : {}),
  };
}

export function extractRedditVideoTranscriptGroups(
  media: RedditContentEntity["media"] | unknown,
  requestedLanguage: string = "en",
): RedditVideoTranscriptGroup[] {
  return extractRedditVideoMediaEntries(media).flatMap((video, videoIndex) => {
    const transcriptGroup = toTranscriptSegments(
      (video as TranscriptCarrier).transcript,
      requestedLanguage,
    );
    if (!transcriptGroup) {
      return [];
    }

    return [
      {
        ...transcriptGroup,
        videoIndex,
      },
    ];
  });
}

export function flattenRedditVideoTranscriptText(
  media: RedditContentEntity["media"] | unknown,
  requestedLanguage: string = "en",
): string {
  return extractRedditVideoTranscriptGroups(media, requestedLanguage)
    .flatMap((group) => group.segments.map((segment) => segment.text.trim()))
    .filter((segment) => segment.length > 0)
    .join(" ")
    .trim();
}
