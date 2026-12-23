import { extractTiktokVideoThumbnailEntries } from "@app/common/features/core/utils/social-media/tiktok-media";
import {
  extractTiktokVideoTranscriptGroups,
  flattenTiktokVideoTranscriptText,
} from "~/features/search/utils/tiktok-video-transcripts";
import { selectPreferredSummaryText } from "../shared/localized";
import {
  joinNonEmptyParts,
  toTrimmedString,
} from "~/features/core/utils/scalar-text";
import { packSocialTextIntoChunks } from "../shared/social-text-chunks";

export function extractTiktokFtsText(row: Record<string, unknown>): string {
  const author =
    row.author && typeof row.author === "object" && !Array.isArray(row.author)
      ? (row.author as { nickname?: unknown; uniqueId?: unknown })
      : null;

  return joinNonEmptyParts([
    typeof author?.nickname === "string" ? author.nickname.trim() : "",
    typeof author?.uniqueId === "string" ? author.uniqueId.trim() : "",
  ]);
}

export function extractTiktokEmbedText(row: Record<string, unknown>): string {
  return joinNonEmptyParts([
    toTrimmedString(row.description),
    ...extractTiktokImageParagraphs(row),
    flattenTiktokVideoTranscriptText(row),
  ]);
}

export function extractTiktokDescriptionText(
  row: Record<string, unknown>,
): string[] {
  const description = toTrimmedString(row.description);
  return description.length > 0 ? packSocialTextIntoChunks(description) : [];
}

function extractTiktokImageParagraphs(row: Record<string, unknown>): string[] {
  return extractTiktokVideoThumbnailEntries(row)
    .map((entry) => entry.description?.trim() ?? "")
    .filter((description) => description.length > 0);
}

export function extractTiktokVideoSummaryTexts(
  row: Record<string, unknown>,
): Array<{ text: string; videoIndex: number }> {
  const media = Array.isArray(row.media) ? row.media : [];
  return media.flatMap((entry, videoIndex) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      return [];
    }
    if ((entry as { type?: unknown }).type !== "video") {
      return [];
    }

    const summary = selectPreferredSummaryText(
      (entry as { summary?: unknown }).summary,
    );

    return summary ? [{ text: summary.text, videoIndex }] : [];
  });
}

export function extractTiktokTranscriptGroups(row: Record<string, unknown>) {
  return extractTiktokVideoTranscriptGroups(row);
}
