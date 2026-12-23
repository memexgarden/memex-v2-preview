import {
  joinNonEmptyParts,
  toTrimmedString,
} from "~/features/core/utils/scalar-text";

export function extractSubstackPublicationFtsText(
  row: Record<string, unknown>,
): string {
  return joinNonEmptyParts([
    toTrimmedString(row.title),
    toTrimmedString(row.description),
    toTrimmedString(row.author_name),
    toTrimmedString(row.feed_url),
    toTrimmedString(row.site_url),
  ]);
}

export function extractSubstackPublicationEmbedText(
  row: Record<string, unknown>,
): string {
  return joinNonEmptyParts([
    toTrimmedString(row.title),
    toTrimmedString(row.description),
    toTrimmedString(row.author_name),
  ]);
}

export function extractSubstackPublicationEmbeddingTexts(
  row: Record<string, unknown>,
): {
  titleText: string;
  descriptionText: string;
} {
  return {
    titleText: joinNonEmptyParts([
      toTrimmedString(row.title),
      toTrimmedString(row.author_name),
    ]),
    descriptionText: toTrimmedString(row.description),
  };
}
