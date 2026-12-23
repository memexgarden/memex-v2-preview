import type {
  ContentEntity,
  ImageContentEntity,
  MediaRangeSelectorEntity,
  SelectorEntity,
  TextSelectorEntity,
  TranscriptSegmentSelectorEntity,
  VideoScreenshotSelectorEntity,
  YoutubeVideoLikeContentEntity,
} from "@app/common/features/page-interactions/types";
import type { ThemeColors } from "@/features/ui-theme/types";
import {
  getPublicImageUrl,
  getPublicPdfImageSelectorImageUrl,
} from "@app/common/features/image-support/utils/image-url";
import { getContentEntityUrl } from "@app/common/features/core/utils/content/content-entity-utils";
import {
  getReferenceContentTitle,
  pickFirstNonEmptyString,
} from "./reference-display-title";
import { resolveImageDescriptionReferenceData } from "./image-description-reference";
import {
  getCanonicalEntityId,
  resolveYoutubeVideoId,
} from "./reference-entity-ids";
import type {
  ReferenceDisplayData,
  ReferenceRuntime,
  ResolvedReference,
  ResolveEntityByAnyId,
} from "./reference-runtime-types";

const selectorTypeToReferenceType = (
  selectorType: SelectorEntity["selector_type"],
): ReferenceRuntime["referenceType"] => {
  switch (selectorType) {
    case "media_range":
      return "youtube-range-selector";
    case "transcript_chunk":
      return "video_transcript";
    case "video_screenshot":
      return "youtube-screenshot";
    case "image":
      return "image";
    case "drawing":
      return "drawing";
    case "text_selector":
    case "text_chunk":
    case "title":
    case "summary":
    case "image_description":
    default:
      return "text-selector";
  }
};

const getSelectorColorValue = (
  selector: SelectorEntity,
  readHighlightColors: ReferenceDisplayData["readHighlightColors"],
): string | undefined => {
  const colorId =
    "color" in selector && typeof selector.color === "number"
      ? selector.color
      : undefined;
  if (colorId == null) {
    return undefined;
  }

  const colors = readHighlightColors()?.config?.colors as
    | Record<number, { value?: string }>
    | Array<{ id: string | number; value?: string }>
    | undefined;
  if (Array.isArray(colors)) {
    return colors.find((color) => Number(color.id) === colorId)?.value;
  }
  return colors?.[colorId]?.value;
};

/** What a reference to a highlight, a range, an image or a drawing shows. */
export const resolveSelectorReference = ({
  selector,
  runtimeConfig,
  userId,
  resolveEntityByAnyId,
  readHighlightColors,
}: Pick<
  ReferenceDisplayData,
  "runtimeConfig" | "userId" | "readHighlightColors"
> & {
  selector: SelectorEntity;
  resolveEntityByAnyId: ResolveEntityByAnyId;
}): ResolvedReference => {
  const resolveCanonicalImageId = (imageRefId?: string): string | undefined => {
    if (!imageRefId) {
      return undefined;
    }
    const resolvedImageEntity = resolveEntityByAnyId(imageRefId);
    return getCanonicalEntityId(resolvedImageEntity, imageRefId);
  };
  const getSelectorTargetDisplayData = (
    targetContent: ContentEntity | null,
  ): Record<string, unknown> => {
    if (!targetContent) {
      return {};
    }

    const targetUrl = getContentEntityUrl(targetContent, runtimeConfig, {
      userId,
      getPublicImageUrl,
      getParentEntity: (id) => resolveEntityByAnyId(id) ?? undefined,
    });

    return {
      title: getReferenceContentTitle(targetContent),
      favicon: targetUrl,
    };
  };

  let data: ResolvedReference["data"] = null;
  let referenceType = selectorTypeToReferenceType(selector.selector_type);
  const contentIdToUse = getCanonicalEntityId(selector, selector.id);
  const content = resolveEntityByAnyId(selector.target_id) ?? null;
  const targetYoutubeEntity = content as YoutubeVideoLikeContentEntity | null;
  const youtubeId =
    resolveYoutubeVideoId(selector.external_id, selector.url) ??
    resolveYoutubeVideoId(
      targetYoutubeEntity?.external_id,
      targetYoutubeEntity?.url,
      targetYoutubeEntity?.id,
    );

  if (selector.selector_type === "image_description") {
    const imageDescriptionData = resolveImageDescriptionReferenceData({
      selector: selector as TextSelectorEntity,
      targetEntity: content,
      userId,
      runtimeConfig,
    });

    if (imageDescriptionData) {
      referenceType = "image";
      data = imageDescriptionData;
    } else {
      const textSelector = selector as TextSelectorEntity;
      const colorId = textSelector.color ?? 1;
      const color = readHighlightColors()?.config?.colors[colorId]
        ?.value as keyof ThemeColors;
      data = {
        ...getSelectorTargetDisplayData(content),
        highlight: textSelector.quote,
        content: textSelector.content,
        color: color,
      };
    }
  } else if (referenceType === "text-selector") {
    const textSelector = selector as TextSelectorEntity;
    const colorId = textSelector.color ?? 1;
    const color = readHighlightColors()?.config?.colors[colorId]
      ?.value as keyof ThemeColors;
    data = {
      ...getSelectorTargetDisplayData(content),
      highlight: textSelector.quote,
      content: textSelector.content,
      color: color,
    };
  } else if (referenceType === "youtube-range-selector") {
    const youtubeRangeSelector = selector as MediaRangeSelectorEntity;
    data = {
      startTime: youtubeRangeSelector.start_time,
      endTime: youtubeRangeSelector.end_time ?? undefined,
      title: (content as YoutubeVideoLikeContentEntity)?.title,
      youtubeId,
    };
  } else if (
    referenceType === "video_transcript" ||
    referenceType === "transcript-segment" ||
    referenceType === "youtube-segment"
  ) {
    const youtubeSegmentSelector = selector as TranscriptSegmentSelectorEntity;
    data = {
      startTime: youtubeSegmentSelector.start_time,
      text: youtubeSegmentSelector.text,
      speakerId:
        youtubeSegmentSelector.speaker_id != null
          ? String(youtubeSegmentSelector.speaker_id)
          : undefined,
      youtubeId,
    };
  } else if (referenceType === "youtube-screenshot") {
    const youtubeScreenshotSelector = selector as VideoScreenshotSelectorEntity;
    const targetContent = resolveEntityByAnyId(
      youtubeScreenshotSelector.target_id,
    ) as YoutubeVideoLikeContentEntity | null;
    const imageIdToUse =
      resolveCanonicalImageId(youtubeScreenshotSelector.image_id) ??
      youtubeScreenshotSelector.image_id;
    data = {
      startTime: youtubeScreenshotSelector.start_time,
      endTime: youtubeScreenshotSelector.end_time ?? undefined,
      title: targetContent?.title,
      imageId: imageIdToUse,
      youtubeId,
      imageUrl:
        userId && imageIdToUse
          ? getPublicImageUrl(
              {
                userId,
                imageId: imageIdToUse,
              },
              runtimeConfig,
            )
          : undefined,
    };
  } else if (referenceType === "image") {
    const imageSelector = selector as SelectorEntity & {
      image_id?: string;
      image?: string;
      description?: string;
    };
    const colorValue = getSelectorColorValue(selector, readHighlightColors);
    const targetEntity = resolveEntityByAnyId(
      imageSelector.target_id,
    ) as ContentEntity | null;
    const imageSelectorMetadata = imageSelector as {
      asset_type?: unknown;
      pageStart?: unknown;
      pageEnd?: unknown;
    };
    const isPdfImageSelector =
      targetEntity?.type === "pdf" ||
      imageSelectorMetadata.asset_type === "extracted_raster" ||
      typeof imageSelectorMetadata.pageStart === "number" ||
      typeof imageSelectorMetadata.pageEnd === "number";
    if (isPdfImageSelector) {
      const rawImageId = pickFirstNonEmptyString(
        imageSelector.image_id,
        imageSelector.image,
      );
      const imageEntity = resolveEntityByAnyId(
        rawImageId,
      ) as ImageContentEntity | null;
      const imageIdToUse = getCanonicalEntityId(imageEntity, rawImageId);
      const dataUrl = pickFirstNonEmptyString(
        imageEntity?.source_url?.startsWith("data:")
          ? imageEntity.source_url
          : undefined,
        imageEntity?.original_url?.startsWith("data:")
          ? imageEntity.original_url
          : undefined,
      );
      data = {
        imageId: imageIdToUse ?? imageSelector.id,
        imageUrl:
          dataUrl ??
          (userId && imageIdToUse
            ? getPublicImageUrl(
                {
                  userId,
                  imageId: imageIdToUse,
                },
                runtimeConfig,
              )
            : getPublicPdfImageSelectorImageUrl(
                {
                  pdfContentEntityId: imageSelector.target_id,
                  imageSelectorContentEntityId: imageSelector.id,
                },
                runtimeConfig,
              )),
        comment:
          typeof imageSelector.description === "string"
            ? imageSelector.description
            : "",
        colorValue,
      };
    } else {
      const rawImageId = pickFirstNonEmptyString(
        imageSelector.image_id,
        imageSelector.image,
        imageSelector.target_id,
      );
      const imageEntity = resolveEntityByAnyId(
        rawImageId,
      ) as ImageContentEntity | null;
      const imageIdToUse = getCanonicalEntityId(imageEntity, rawImageId);
      const selectorDescription =
        typeof imageSelector.description === "string"
          ? imageSelector.description
          : undefined;
      data = {
        imageId: imageIdToUse,
        imageUrl:
          userId && imageIdToUse
            ? getPublicImageUrl(
                {
                  userId,
                  imageId: imageIdToUse,
                },
                runtimeConfig,
              )
            : undefined,
        comment: selectorDescription ?? imageEntity?.description ?? "",
        colorValue,
      };
    }
  } else if (referenceType === "drawing") {
    data = {
      title:
        (selector as SelectorEntity & { description?: string }).description ??
        "PDF drawing",
    };
  }

  return { data, referenceType, contentIdToUse, content };
};
