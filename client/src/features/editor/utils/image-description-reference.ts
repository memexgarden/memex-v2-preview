import type {
  ContentEntity,
  ImageContentEntity,
  ImageMediaEntry,
  TextSelectorEntity,
  VideoMediaEntry,
} from "@app/common/features/page-interactions/types";
import type { ImageUrlRuntimeConfig } from "@app/common/features/core/utils/runtime-config";
import {
  getPublicImageUrl,
  getPublicPdfImageSelectorImageUrl,
  resolvePdfImageSelectorContentIdFromSourceRef,
} from "@app/common/features/image-support/utils/image-url";
import { pickFirstNonEmptyString } from "./reference-display-title";
import { getCanonicalEntityId } from "./reference-entity-ids";

const parseOptionalFiniteNumber = (value: unknown): number | undefined => {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
};

type ImageDescriptionSelectorEntity = TextSelectorEntity & {
  asset_type?: unknown;
  media_index?: unknown;
  pageStart?: unknown;
  pageEnd?: unknown;
  source_ref?: unknown;
};

const isImageMediaEntry = (entry: unknown): entry is ImageMediaEntry => {
  return (
    entry != null &&
    typeof entry === "object" &&
    (entry as { type?: unknown }).type === "image"
  );
};

const getImageUrlFromImageMediaEntry = (
  entry: ImageMediaEntry,
  runtimeConfig: ImageUrlRuntimeConfig,
  userId?: string,
): string | undefined => {
  if (entry.asset_id && userId) {
    return getPublicImageUrl(
      {
        userId,
        imageId: entry.asset_id,
      },
      runtimeConfig,
    );
  }
  return pickFirstNonEmptyString(entry.original_url);
};

export const resolveImageDescriptionReferenceData = (params: {
  selector: TextSelectorEntity;
  targetEntity: ContentEntity | null;
  userId?: string;
  runtimeConfig: ImageUrlRuntimeConfig;
}): Record<string, unknown> | null => {
  const { selector, targetEntity, userId, runtimeConfig } = params;
  const selectorMetadata = selector as ImageDescriptionSelectorEntity;

  if (targetEntity?.type === "image") {
    const imageEntity = targetEntity as ImageContentEntity;
    const imageIdToUse =
      getCanonicalEntityId(imageEntity, imageEntity.id) ?? imageEntity.id;
    const dataUrl = pickFirstNonEmptyString(
      imageEntity.source_url?.startsWith("data:")
        ? imageEntity.source_url
        : undefined,
      imageEntity.original_url?.startsWith("data:")
        ? imageEntity.original_url
        : undefined,
    );

    return {
      imageId: imageIdToUse,
      imageUrl:
        dataUrl ??
        (userId
          ? getPublicImageUrl(
              {
                userId,
                imageId: imageIdToUse,
              },
              runtimeConfig,
            )
          : undefined),
      comment: selector.quote ?? imageEntity.description ?? "",
    };
  }

  if (
    targetEntity?.type === "pdf" &&
    (typeof selectorMetadata.source_ref === "string" ||
      parseOptionalFiniteNumber(selectorMetadata.pageStart) != null ||
      parseOptionalFiniteNumber(selectorMetadata.media_index) != null)
  ) {
    const imageSelectorContentEntityId =
      resolvePdfImageSelectorContentIdFromSourceRef({
        sourceRef: selectorMetadata.source_ref,
      });
    if (!imageSelectorContentEntityId) {
      return null;
    }

    return {
      imageId: imageSelectorContentEntityId,
      imageUrl: getPublicPdfImageSelectorImageUrl(
        {
          pdfContentEntityId: targetEntity.id,
          imageSelectorContentEntityId,
        },
        runtimeConfig,
      ),
      comment: selector.quote ?? "",
    };
  }

  const media = (targetEntity as { media?: unknown } | null)?.media;
  if (!Array.isArray(media)) {
    return null;
  }

  const mediaIndex = parseOptionalFiniteNumber(selectorMetadata.media_index);
  const mediaEntryAtIndex =
    mediaIndex == null ? undefined : media[Math.trunc(mediaIndex)];
  const imageEntry =
    mediaIndex == null
      ? media.find(isImageMediaEntry)
      : isImageMediaEntry(mediaEntryAtIndex)
        ? mediaEntryAtIndex
        : undefined;

  if (!imageEntry) {
    const videoEntry =
      mediaIndex == null
        ? media.find(
            (entry): entry is VideoMediaEntry =>
              entry != null &&
              typeof entry === "object" &&
              (entry as { type?: unknown }).type === "video",
          )
        : mediaEntryAtIndex != null &&
            typeof mediaEntryAtIndex === "object" &&
            (mediaEntryAtIndex as { type?: unknown }).type === "video"
          ? (mediaEntryAtIndex as VideoMediaEntry)
          : undefined;
    const thumbnail = videoEntry?.thumbnail;
    if (!thumbnail) {
      return null;
    }
    return {
      imageId: thumbnail.asset_id ?? selector.id,
      imageUrl: getImageUrlFromImageMediaEntry(
        thumbnail,
        runtimeConfig,
        userId,
      ),
      comment: selector.quote ?? thumbnail.description ?? "",
    };
  }

  return {
    imageId: imageEntry.asset_id ?? selector.id,
    imageUrl: getImageUrlFromImageMediaEntry(imageEntry, runtimeConfig, userId),
    comment: selector.quote ?? imageEntry.description ?? "",
  };
};
