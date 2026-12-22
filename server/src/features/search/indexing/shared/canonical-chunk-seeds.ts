import {
  extractSocialDisplayNameParts,
  normalizeSocialDisplayName,
  normalizeSocialHandle,
} from "../../extractors/shared/social-text-chunks";
import { buildGenericSelectorChunkSpecs } from "./selector-chunks";
import type { SelectorChunkSpec } from "../../types";
import type { PendingEmbedding } from "./types";

type TextChunkSeed = {
  chunkRole: PendingEmbedding["type"];
  fieldKey: string;
  text: string;
  itemKey?: string;
  index?: number;
  selectorType?: SelectorChunkSpec["selectorType"];
  metadata?: Record<string, unknown>;
};

export const normalizeChunkText = (text: string): string => text.trim();

export const toMediaItemKey = (mediaIndex: number): string =>
  `media-${mediaIndex}`;

export function normalizeRecordString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : undefined;
}

const getRecordString = (
  record: Record<string, unknown> | undefined,
  key: string,
): string | undefined => {
  const value = record?.[key];
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : undefined;
};

export const getImageDescriptionMediaSeeds = (params: {
  contentType: string;
  row: Record<string, unknown>;
}): TextChunkSeed[] => {
  const media = Array.isArray(params.row.media) ? params.row.media : [];

  return media.flatMap((entry, mediaIndex) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      return [];
    }

    const item = entry as Record<string, unknown>;
    const thumbnail =
      item.thumbnail &&
      typeof item.thumbnail === "object" &&
      !Array.isArray(item.thumbnail)
        ? (item.thumbnail as Record<string, unknown>)
        : undefined;
    const imageRecord = item.type === "image" ? item : thumbnail;
    const text = getRecordString(imageRecord, "description");
    const assetId = normalizeRecordString(imageRecord?.asset_id);
    if (!text) {
      return [];
    }

    return [
      {
        chunkRole: "imageDescription" as const,
        fieldKey:
          params.contentType === "youtube" ||
          params.contentType === "youtubeShorts"
            ? "thumbnailDescription"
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
      },
    ];
  });
};

export function buildTextSelectorChunkSeeds(params: {
  items: TextChunkSeed[];
}): SelectorChunkSpec[] {
  return buildGenericSelectorChunkSpecs(
    params.items
      .map((item) => ({
        type: item.chunkRole,
        fieldKey: item.fieldKey,
        ...(item.itemKey ? { itemKey: item.itemKey } : {}),
        ...(item.index != null ? { index: item.index } : {}),
        ...(item.selectorType ? { selectorType: item.selectorType } : {}),
        text: normalizeChunkText(item.text),
        metadata: item.metadata,
      }))
      .filter((item) => item.text.length > 0),
  );
}

export function buildTitleChunkSeeds(
  row: Record<string, unknown>,
): TextChunkSeed[] {
  const title =
    typeof row.title === "string" ? normalizeChunkText(row.title) : "";

  return title.length > 0
    ? [{ chunkRole: "title", fieldKey: "title", text: title }]
    : [];
}

export function buildTitleSelectorChunkSpecs(
  row: Record<string, unknown>,
): SelectorChunkSpec[] {
  return buildGenericSelectorChunkSpecs(
    buildTitleChunkSeeds(row).map((item) => ({
      type: item.chunkRole,
      fieldKey: item.fieldKey,
      ...(item.itemKey ? { itemKey: item.itemKey } : {}),
      ...(item.index != null ? { index: item.index } : {}),
      ...(item.selectorType ? { selectorType: item.selectorType } : {}),
      text: item.text,
      metadata: item.metadata,
    })),
  );
}

export function buildSocialIdentityChunkSeeds(params: {
  handle?: string;
  displayName?: string;
  handleFieldKey: string;
  nameFieldKey: string;
}): SelectorChunkSpec[] {
  const handle = params.handle ? normalizeSocialHandle(params.handle) : "";
  const displayName = params.displayName
    ? normalizeSocialDisplayName(params.displayName)
    : "";
  const nameParts = extractSocialDisplayNameParts(displayName);

  return buildTextSelectorChunkSeeds({
    items: [
      ...(handle
        ? [
            {
              chunkRole: "social_handle" as const,
              fieldKey: "socialHandle",
              text: handle,
              selectorType: "social_handle" as const,
              metadata: {
                source_field: params.handleFieldKey,
              },
            },
            {
              chunkRole: "social_handle_text" as const,
              fieldKey: "socialHandleText",
              text: handle,
              selectorType: "social_handle_text" as const,
              metadata: {
                source_field: params.handleFieldKey,
              },
            },
          ]
        : []),
      ...(displayName
        ? [
            {
              chunkRole: "social_name_text" as const,
              fieldKey: "socialNameText",
              text: displayName,
              selectorType: "social_name_text" as const,
              metadata: {
                source_field: params.nameFieldKey,
              },
            },
          ]
        : []),
      ...nameParts.map((part) => ({
        chunkRole: "social_name_part" as const,
        fieldKey: "socialNamePart",
        itemKey: part,
        text: part,
        selectorType: "social_name_part" as const,
        metadata: {
          source_field: params.nameFieldKey,
        },
      })),
    ],
  });
}

export function getRowString(
  row: Record<string, unknown>,
  key: string,
): string {
  return typeof row[key] === "string" ? row[key].trim() : "";
}

export function getFirstRowString(
  row: Record<string, unknown>,
  keys: string[],
): string {
  for (const key of keys) {
    const value = getRowString(row, key);
    if (value.length > 0) {
      return value;
    }
  }

  return "";
}
