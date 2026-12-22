import {
  extractInstagramProfileEmbeddingTexts,
  extractInstagramProfileImageDescriptions,
} from "../../extractors/types/instagram";
import { extractSubstackPublicationEmbeddingTexts } from "../../extractors/types/substack-publication";
import { extractSubredditEmbeddingTexts } from "../../extractors/types/subreddit";
import {
  extractTwitterProfileEmbeddingTexts,
  extractTwitterProfileImageDescriptions,
} from "../../extractors/types/twitter-profile";
import { extractLinkedInProfileEmbeddingTexts } from "../../extractors/types/linkedin-profile";
import { extractLinkedInCompanyEmbeddingTexts } from "../../extractors/types/linkedin-company";
import { extractYoutubeChannelEmbeddingTexts } from "../../extractors/types/youtube-channel";
import type { SelectorChunkSpec } from "./selector-chunks";
import {
  normalizeChunkText,
  buildTitleSelectorChunkSpecs,
  buildTextSelectorChunkSeeds,
  normalizeRecordString,
  toMediaItemKey,
  buildSocialIdentityChunkSeeds,
} from "./canonical-chunk-seeds";

export function buildSubredditChunkSpecs(params: {
  row: Record<string, unknown>;
}): SelectorChunkSpec[] {
  const { nameText, descriptionText } = extractSubredditEmbeddingTexts(
    params.row,
  );
  const normalizedTitle = normalizeChunkText(
    typeof params.row.title === "string" ? params.row.title : "",
  );
  const normalizedSubredditName =
    typeof params.row.subreddit_name === "string"
      ? normalizeChunkText(params.row.subreddit_name)
      : "";
  return [
    ...buildTitleSelectorChunkSpecs(params.row),
    ...buildTextSelectorChunkSeeds({
      items: [
        ...((normalizedSubredditName || nameText) &&
        normalizeChunkText(nameText) !== normalizedTitle
          ? [
              {
                chunkRole: "main" as const,
                fieldKey: "main",
                text:
                  normalizedTitle.length > 0 &&
                  normalizedSubredditName.length > 0
                    ? normalizedSubredditName
                    : nameText,
              },
            ]
          : []),
        ...(descriptionText
          ? [
              {
                chunkRole: "summary" as const,
                fieldKey: "summary",
                text: descriptionText,
                selectorType: "summary" as const,
              },
            ]
          : []),
      ],
    }),
  ];
}

export function buildSubstackPublicationChunkSpecs(params: {
  row: Record<string, unknown>;
}): SelectorChunkSpec[] {
  const { titleText, descriptionText } =
    extractSubstackPublicationEmbeddingTexts(params.row);
  return [
    ...buildTitleSelectorChunkSpecs({
      title: titleText,
    }),
    ...buildTextSelectorChunkSeeds({
      items: descriptionText
        ? [
            {
              chunkRole: "summary" as const,
              fieldKey: "summary",
              text: descriptionText,
              selectorType: "summary" as const,
            },
          ]
        : [],
    }),
  ];
}

export function buildTwitterProfileChunkSpecs(params: {
  row: Record<string, unknown>;
}): SelectorChunkSpec[] {
  const { nameText, descriptionText } = extractTwitterProfileEmbeddingTexts(
    params.row,
  );
  return [
    ...buildTitleSelectorChunkSpecs({
      title: nameText,
    }),
    ...buildTextSelectorChunkSeeds({
      items: [
        ...(descriptionText
          ? [
              {
                chunkRole: "summary" as const,
                fieldKey: "summary",
                text: descriptionText,
                selectorType: "summary" as const,
              },
            ]
          : []),
        ...extractTwitterProfileImageDescriptions(params.row).map(
          ({ text, mediaIndex }) => {
            const mediaEntry =
              Array.isArray(params.row.media) &&
              params.row.media[mediaIndex] &&
              typeof params.row.media[mediaIndex] === "object" &&
              !Array.isArray(params.row.media[mediaIndex])
                ? (params.row.media[mediaIndex] as Record<string, unknown>)
                : undefined;
            const assetId = normalizeRecordString(mediaEntry?.asset_id);

            return {
              chunkRole: "imageDescription" as const,
              fieldKey:
                mediaIndex === 0
                  ? "avatarDescription"
                  : mediaIndex === 1
                    ? "bannerDescription"
                    : "imageDescription",
              text,
              itemKey: toMediaItemKey(mediaIndex),
              metadata: {
                media_index: mediaIndex,
                ...(assetId
                  ? {
                      asset_id: assetId,
                      image_description_source: "referenced_image_asset",
                    }
                  : {}),
              },
            };
          },
        ),
      ],
    }),
    ...buildSocialIdentityChunkSeeds({
      handle: normalizeRecordString(params.row.author_handle),
      displayName: nameText,
      handleFieldKey: "author_handle",
      nameFieldKey: "author_name",
    }),
  ];
}

export function buildInstagramProfileChunkSpecs(params: {
  row: Record<string, unknown>;
}): SelectorChunkSpec[] {
  const { nameText, descriptionText } = extractInstagramProfileEmbeddingTexts(
    params.row,
  );
  return [
    ...buildTitleSelectorChunkSpecs({
      title: nameText,
    }),
    ...buildTextSelectorChunkSeeds({
      items: [
        ...(descriptionText
          ? [
              {
                chunkRole: "summary" as const,
                fieldKey: "summary",
                text: descriptionText,
                selectorType: "summary" as const,
              },
            ]
          : []),
        ...extractInstagramProfileImageDescriptions(params.row).map(
          ({ text, mediaIndex }) => {
            const mediaEntry =
              Array.isArray(params.row.media) &&
              params.row.media[mediaIndex] &&
              typeof params.row.media[mediaIndex] === "object" &&
              !Array.isArray(params.row.media[mediaIndex])
                ? (params.row.media[mediaIndex] as Record<string, unknown>)
                : undefined;
            const assetId = normalizeRecordString(mediaEntry?.asset_id);

            return {
              chunkRole: "imageDescription" as const,
              fieldKey: "avatarDescription",
              text,
              itemKey: toMediaItemKey(mediaIndex),
              metadata: {
                media_index: mediaIndex,
                ...(assetId
                  ? {
                      asset_id: assetId,
                      image_description_source: "referenced_image_asset",
                    }
                  : {}),
              },
            };
          },
        ),
      ],
    }),
    ...buildSocialIdentityChunkSeeds({
      handle: normalizeRecordString(params.row.author_handle),
      displayName: nameText,
      handleFieldKey: "author_handle",
      nameFieldKey: "author_name",
    }),
  ];
}

export function buildLinkedInProfileChunkSpecs(params: {
  row: Record<string, unknown>;
}): SelectorChunkSpec[] {
  const { nameText, descriptionText } = extractLinkedInProfileEmbeddingTexts(
    params.row,
  );
  return [
    ...buildTitleSelectorChunkSpecs({
      title: nameText,
    }),
    ...buildTextSelectorChunkSeeds({
      items: descriptionText
        ? [
            {
              chunkRole: "summary" as const,
              fieldKey: "summary",
              text: descriptionText,
              selectorType: "summary" as const,
            },
          ]
        : [],
    }),
    ...buildSocialIdentityChunkSeeds({
      handle: normalizeRecordString(params.row.author_handle),
      displayName: nameText,
      handleFieldKey: "author_handle",
      nameFieldKey: "author_name",
    }),
  ];
}

export function buildLinkedInCompanyChunkSpecs(params: {
  row: Record<string, unknown>;
}): SelectorChunkSpec[] {
  const { nameText, descriptionText, companyFactsText } =
    extractLinkedInCompanyEmbeddingTexts(params.row);
  return [
    ...buildTitleSelectorChunkSpecs({
      title: nameText,
    }),
    ...buildTextSelectorChunkSeeds({
      items: [
        ...(descriptionText
          ? [
              {
                chunkRole: "summary" as const,
                fieldKey: "summary",
                text: descriptionText,
                selectorType: "summary" as const,
              },
            ]
          : []),
        ...(companyFactsText
          ? [
              {
                chunkRole: "metadata" as const,
                fieldKey: "companyFacts",
                text: companyFactsText,
              },
            ]
          : []),
      ],
    }),
  ];
}

export function buildRumbleChannelChunkSpecs(params: {
  row: Record<string, unknown>;
}): SelectorChunkSpec[] {
  const channelTitle = normalizeRecordString(params.row.title);
  const channelPath = normalizeRecordString(params.row.channel_path);
  return [
    ...buildTitleSelectorChunkSpecs({ title: channelTitle }),
    ...buildSocialIdentityChunkSeeds({
      handle: channelPath?.split("/").pop(),
      displayName: channelTitle,
      handleFieldKey: "channel_path",
      nameFieldKey: "title",
    }),
  ];
}

export function buildYoutubeChannelChunkSpecs(params: {
  row: Record<string, unknown>;
}): SelectorChunkSpec[] {
  const { titleText, descriptionText } = extractYoutubeChannelEmbeddingTexts(
    params.row,
  );
  return [
    ...buildTitleSelectorChunkSpecs({
      title: titleText,
    }),
    ...buildTextSelectorChunkSeeds({
      items: descriptionText
        ? [
            {
              chunkRole: "summary" as const,
              fieldKey: "summary",
              text: descriptionText,
              selectorType: "summary" as const,
            },
          ]
        : [],
    }),
    ...buildSocialIdentityChunkSeeds({
      handle: normalizeRecordString(params.row.channel_handle),
      displayName: titleText,
      handleFieldKey: "channel_handle",
      nameFieldKey: "title",
    }),
  ];
}
