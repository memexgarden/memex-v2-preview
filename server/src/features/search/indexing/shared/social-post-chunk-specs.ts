import {
  extractFacebookTextParagraphs,
  extractFacebookTranscriptGroups,
  extractFacebookVideoSummaryTexts,
} from "../../extractors/types/facebook";
import {
  extractInstagramCaptionText,
  extractInstagramTranscriptGroups,
  extractInstagramVideoSummaryTexts,
} from "../../extractors/types/instagram";
import {
  extractTwitterTextParagraphs,
  extractTwitterTranscriptGroups,
  extractTwitterVideoSummaryTexts,
} from "../../extractors/types/twitter";
import {
  extractRedditTextParagraphs,
  extractRedditTranscriptGroups,
  extractRedditVideoSummaryTexts,
} from "../../extractors/types/reddit";
import {
  extractTiktokDescriptionText,
  extractTiktokTranscriptGroups,
  extractTiktokVideoSummaryTexts,
} from "../../extractors/types/tiktok";
import {
  extractLinkedInChunkText,
  extractLinkedInTranscriptGroups,
} from "../../extractors/types/linkedin";
import type { SelectorChunkSpec } from "./selector-chunks";
import {
  buildTitleSelectorChunkSpecs,
  buildTextSelectorChunkSeeds,
  getImageDescriptionMediaSeeds,
  toMediaItemKey,
  normalizeChunkText,
  buildSocialIdentityChunkSeeds,
  normalizeRecordString,
} from "./canonical-chunk-seeds";
import { buildVideoTranscriptSelectorChunkSpecs } from "./video-transcript-chunk-specs";

export function buildTwitterChunkSpecs(params: {
  contentType: string;
  row: Record<string, unknown>;
}): SelectorChunkSpec[] {
  return [
    ...buildTitleSelectorChunkSpecs(params.row),
    ...buildTextSelectorChunkSeeds({
      items: [
        ...extractTwitterTextParagraphs(params.row).map((text, index) => ({
          chunkRole: "chunk" as const,
          fieldKey: "textChunk",
          text,
          index,
        })),
        ...getImageDescriptionMediaSeeds({
          contentType: params.contentType,
          row: params.row,
        }),
        ...extractTwitterVideoSummaryTexts(params.row).map(
          ({ text, videoIndex }) => ({
            chunkRole: "videoSummary" as const,
            fieldKey: "videoSummary",
            text,
            itemKey: toMediaItemKey(videoIndex),
            metadata: { media_index: videoIndex },
          }),
        ),
      ],
    }),
    ...buildVideoTranscriptSelectorChunkSpecs(
      extractTwitterTranscriptGroups(params.row),
    ),
  ];
}

export function buildLinkedInChunkSpecs(params: {
  contentType: string;
  row: Record<string, unknown>;
}): SelectorChunkSpec[] {
  const postText = extractLinkedInChunkText(params.row);
  return [
    ...buildTextSelectorChunkSeeds({
      items: [
        ...(postText
          ? [
              {
                chunkRole: "main" as const,
                fieldKey: "main",
                text: postText,
              },
            ]
          : []),
        ...getImageDescriptionMediaSeeds({
          contentType: params.contentType,
          row: params.row,
        }),
      ],
    }),
    ...buildVideoTranscriptSelectorChunkSpecs(
      extractLinkedInTranscriptGroups(params.row),
    ),
  ];
}

export function buildRedditChunkSpecs(params: {
  contentType: string;
  row: Record<string, unknown>;
}): SelectorChunkSpec[] {
  const redditTitle = normalizeChunkText(
    typeof params.row.title === "string" ? params.row.title : "",
  );
  const redditTextChunks = extractRedditTextParagraphs(params.row).filter(
    (text) => normalizeChunkText(text) !== redditTitle,
  );
  return [
    ...buildTitleSelectorChunkSpecs(params.row),
    ...buildTextSelectorChunkSeeds({
      items: [
        ...redditTextChunks.map((text, index) => ({
          fieldKey: "textChunk",
          chunkRole: "chunk" as const,
          text,
          index,
        })),
        ...getImageDescriptionMediaSeeds({
          contentType: params.contentType,
          row: params.row,
        }),
        ...extractRedditVideoSummaryTexts(params.row).map(
          ({ text, videoIndex }) => ({
            chunkRole: "videoSummary" as const,
            fieldKey: "videoSummary",
            text,
            itemKey: toMediaItemKey(videoIndex),
            metadata: { media_index: videoIndex },
          }),
        ),
      ],
    }),
    ...buildVideoTranscriptSelectorChunkSpecs(
      extractRedditTranscriptGroups(params.row),
    ),
  ];
}

export function buildTiktokChunkSpecs(params: {
  contentType: string;
  row: Record<string, unknown>;
}): SelectorChunkSpec[] {
  return [
    ...buildTextSelectorChunkSeeds({
      items: [
        ...extractTiktokDescriptionText(params.row).map((text) => ({
          chunkRole: "description" as const,
          fieldKey: "description",
          text,
        })),
        ...getImageDescriptionMediaSeeds({
          contentType: params.contentType,
          row: params.row,
        }),
        ...extractTiktokVideoSummaryTexts(params.row).map(
          ({ text, videoIndex }) => ({
            chunkRole: "videoSummary" as const,
            fieldKey: "videoSummary",
            text,
            itemKey: toMediaItemKey(videoIndex),
            metadata: { media_index: videoIndex },
          }),
        ),
      ],
    }),
    ...buildVideoTranscriptSelectorChunkSpecs(
      extractTiktokTranscriptGroups(params.row),
    ),
  ];
}

export function buildFacebookChunkSpecs(params: {
  contentType: string;
  row: Record<string, unknown>;
}): SelectorChunkSpec[] {
  return [
    ...buildTextSelectorChunkSeeds({
      items: [
        ...extractFacebookTextParagraphs(params.row).map((text, index) => ({
          chunkRole: "text" as const,
          fieldKey: "textChunk",
          text,
          index,
        })),
        ...getImageDescriptionMediaSeeds({
          contentType: params.contentType,
          row: params.row,
        }),
        ...extractFacebookVideoSummaryTexts(params.row).map(
          ({ text, videoIndex }) => ({
            chunkRole: "videoSummary" as const,
            fieldKey: "videoSummary",
            text,
            itemKey: toMediaItemKey(videoIndex),
            metadata: { media_index: videoIndex },
          }),
        ),
      ],
    }),
    ...buildVideoTranscriptSelectorChunkSpecs(
      extractFacebookTranscriptGroups(params.row),
    ),
  ];
}

export function buildInstagramChunkSpecs(params: {
  contentType: string;
  row: Record<string, unknown>;
}): SelectorChunkSpec[] {
  return [
    ...buildTextSelectorChunkSeeds({
      items: [
        ...extractInstagramCaptionText(params.row).map((text, index) => ({
          chunkRole: "text" as const,
          fieldKey: "captionChunk",
          text,
          index,
        })),
        ...getImageDescriptionMediaSeeds({
          contentType: params.contentType,
          row: params.row,
        }),
        ...extractInstagramVideoSummaryTexts(params.row).map(
          ({ text, videoIndex }) => ({
            chunkRole: "videoSummary" as const,
            fieldKey: "videoSummary",
            text,
            itemKey: toMediaItemKey(videoIndex),
            metadata: { media_index: videoIndex },
          }),
        ),
      ],
    }),
    ...buildVideoTranscriptSelectorChunkSpecs(
      extractInstagramTranscriptGroups(params.row),
    ),
    ...buildSocialIdentityChunkSeeds({
      handle: normalizeRecordString(params.row.author_handle),
      displayName: normalizeRecordString(params.row.author_name),
      handleFieldKey: "author_handle",
      nameFieldKey: "author_name",
    }),
  ];
}
