import {
  extractRedditImageMediaEntries,
  extractRedditVideoMediaEntries,
} from "@app/common/features/core/utils/social-media/reddit-media";

function toNonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }

  const normalized = value.trim();
  return normalized.length > 0 ? normalized : null;
}

export function extractRedditImageAnalysisDescriptions(
  media: unknown,
): string[] {
  return [
    ...extractRedditImageMediaEntries(media),
    ...extractRedditVideoMediaEntries(media)
      .map((entry) => entry.thumbnail)
      .filter((entry): entry is NonNullable<typeof entry> => entry != null),
  ]
    .map((entry) => toNonEmptyString(entry.description))
    .filter((description): description is string => description != null);
}
