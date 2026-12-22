import type { ContentEntity } from "@app/common/features/page-interactions/types";
import {
  flattenLocalizedSummaryText,
  flattenLocalizedTranscriptText,
} from "@app/common/features/core/utils/content/localized-metadata";
import type { SearchResultEntity } from "@/features/search/types";

export function getContentSummary(entity: SearchResultEntity): string | null {
  const rawSummary = (entity as ContentEntity & { summary?: unknown }).summary;
  const directSummary =
    typeof rawSummary === "string"
      ? rawSummary.trim()
      : flattenLocalizedSummaryText(rawSummary);
  if (directSummary.length > 0) {
    return directSummary;
  }

  const media = (entity as ContentEntity & { media?: unknown }).media;
  if (!Array.isArray(media)) {
    return null;
  }

  const mediaSummary = media
    .filter(
      (mediaEntry): mediaEntry is Record<string, unknown> =>
        typeof mediaEntry === "object" && mediaEntry != null,
    )
    .map((mediaEntry) => flattenLocalizedSummaryText(mediaEntry.summary))
    .filter((value) => value.length > 0)
    .join("\n\n");

  return mediaSummary.length > 0 ? mediaSummary : null;
}

export function getMediaTranscript(entity: SearchResultEntity): string | null {
  if (
    entity.type !== "instagram" &&
    entity.type !== "tiktok" &&
    entity.type !== "twitter" &&
    entity.type !== "youtube" &&
    entity.type !== "youtubeShorts" &&
    entity.type !== "reddit"
  ) {
    return null;
  }

  const transcript = (entity.media ?? [])
    .filter((mediaEntry) => mediaEntry.type === "video")
    .map((mediaEntry) => flattenLocalizedTranscriptText(mediaEntry.transcript))
    .filter((value) => value.length > 0)
    .join("\n\n");

  return transcript.length > 0 ? transcript : null;
}
