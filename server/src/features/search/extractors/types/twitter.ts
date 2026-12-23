import { extractTwitterImageAnalysisDescriptions } from "@app/common/features/core/utils/social-media/twitter-image-analysis";
import {
  extractTwitterVideoTranscriptGroups,
  flattenTwitterVideoTranscriptText,
} from "@app/common/features/core/utils/social-media/twitter-video-transcripts";
import { selectPreferredSummaryText } from "../shared/localized";
import {
  joinNonEmptyParts,
  toTrimmedString,
} from "~/features/core/utils/scalar-text";
import { packSocialTextIntoChunks } from "../shared/social-text-chunks";

export function extractTwitterFtsText(row: Record<string, unknown>): string {
  return joinNonEmptyParts([
    toTrimmedString(row.author_handle),
    toTrimmedString(row.author_name),
  ]);
}

export function extractTwitterEmbedText(row: Record<string, unknown>): string {
  return joinNonEmptyParts([
    toTrimmedString(row.text),
    flattenTwitterVideoTranscriptText(row.media ?? row),
    ...extractTwitterImageAnalysisDescriptions(row.media ?? row),
  ]);
}

export function extractTwitterTextParagraphs(
  row: Record<string, unknown>,
): string[] {
  return typeof row.text === "string" ? packSocialTextIntoChunks(row.text) : [];
}

export function extractTwitterVideoSummaryTexts(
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

export function extractTwitterTranscriptGroups(row: Record<string, unknown>) {
  return extractTwitterVideoTranscriptGroups(row.media ?? row);
}
