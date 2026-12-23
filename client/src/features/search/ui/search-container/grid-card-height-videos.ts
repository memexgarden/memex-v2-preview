import type {
  GridCardHeightInput,
  GridCardHeightResult,
} from "./grid-card-height-types";
import { RESULT_CARD_TEXT_BODY_HORIZONTAL_INSET_PX } from "../result-cards/utils/text-body-layout";
import type {
  RumbleContentEntity,
  TiktokContentEntity,
  VideoMediaEntry,
  YoutubeContentEntity,
} from "@app/common/features/page-interactions/types";
import {
  SHRUNK_TEXT_LINES_WITHOUT_MEDIA,
  SHRUNK_TEXT_LINES_WITH_MEDIA,
} from "../result-cards/constants";
import {
  SOCIAL_AUTHOR_HEADER_NO_META_PX,
  SOCIAL_AUTHOR_HEADER_WITH_META_PX,
  describeSnippets,
  getAspectHeightPx,
  resolveTextBodyHeight,
  trimNonEmpty,
} from "./grid-card-height-layout";
import { extractPrimaryTiktokVideoEntry } from "@app/common/features/core/utils/social-media/tiktok-media";
import { getYoutubePreferredSummary } from "@app/common/features/core/utils/social-media/youtube-media";

/** Height models of the video cards: YouTube, Rumble and TikTok. */

/** YouTube video and Shorts cards. */
export const estimateYoutubeCardHeight = ({
  entity,
  cardWidthPx,
  mediaWidthPx,
  displaySnippets,
  finalize,
}: GridCardHeightInput): GridCardHeightResult => {
  const videoEntity = entity as YoutubeContentEntity;
  const summary = getYoutubePreferredSummary(videoEntity)?.value.trim();
  const description = summary || videoEntity.description;
  const mediaHeightPx = getAspectHeightPx(mediaWidthPx, 16, 9);
  const textBody =
    displaySnippets.length > 0
      ? describeSnippets(displaySnippets)
      : description
        ? {
            kind: "blocks" as const,
            blocks: [
              {
                text: description,
                preserveLineBreaks: true,
              },
            ],
            horizontalInsetPx: RESULT_CARD_TEXT_BODY_HORIZONTAL_INSET_PX,
          }
        : ({ kind: "never-clamped" } as const);
  const textResult = resolveTextBodyHeight({
    textBody,
    cardWidthPx,
    collapsedLineCount: SHRUNK_TEXT_LINES_WITH_MEDIA,
  });
  return finalize({
    hasMedia: true,
    hasChildren: true,
    childrenHeightPx: SOCIAL_AUTHOR_HEADER_WITH_META_PX + textResult.heightPx,
    mediaHeightPx,
    exact: textResult.exact,
    reason: textResult.reason,
  });
};

/** Rumble video cards. */
export const estimateRumbleCardHeight = ({
  entity,
  cardWidthPx,
  mediaWidthPx,
  displaySnippets,
  finalize,
}: GridCardHeightInput): GridCardHeightResult => {
  const rumbleEntity = entity as RumbleContentEntity;
  const primaryVideo = rumbleEntity.media?.find(
    (entry): entry is VideoMediaEntry => entry.type === "video",
  );
  const hasMedia =
    trimNonEmpty(primaryVideo?.thumbnail?.asset_id) != null ||
    trimNonEmpty(primaryVideo?.thumbnail?.original_url) != null;
  const mediaHeightPx = hasMedia ? getAspectHeightPx(mediaWidthPx, 16, 9) : 0;
  const hasMeta = trimNonEmpty(rumbleEntity.author_name) != null;
  const headerHeightPx = hasMeta
    ? SOCIAL_AUTHOR_HEADER_WITH_META_PX
    : SOCIAL_AUTHOR_HEADER_NO_META_PX;
  const collapsedLines = hasMedia
    ? SHRUNK_TEXT_LINES_WITH_MEDIA
    : SHRUNK_TEXT_LINES_WITHOUT_MEDIA;
  const textBody =
    displaySnippets.length > 0
      ? describeSnippets(displaySnippets)
      : rumbleEntity.description
        ? {
            kind: "blocks" as const,
            blocks: [
              {
                text: rumbleEntity.description,
                preserveLineBreaks: true,
              },
            ],
            horizontalInsetPx: RESULT_CARD_TEXT_BODY_HORIZONTAL_INSET_PX,
          }
        : ({ kind: "never-clamped" } as const);
  const textResult = resolveTextBodyHeight({
    textBody,
    cardWidthPx,
    collapsedLineCount: collapsedLines,
  });
  return finalize({
    hasMedia,
    hasChildren: true,
    childrenHeightPx: headerHeightPx + textResult.heightPx,
    mediaHeightPx,
    exact: textResult.exact,
    isCompact: textResult.isOverflowing,
    reason: textResult.reason,
  });
};

/** TikTok video cards. */
export const estimateTiktokCardHeight = ({
  entity,
  cardWidthPx,
  mediaWidthPx,
  displaySnippets,
  finalize,
}: GridCardHeightInput): GridCardHeightResult => {
  const tiktokEntity = entity as TiktokContentEntity;
  const videoEntry = extractPrimaryTiktokVideoEntry(tiktokEntity);
  const hasMedia =
    trimNonEmpty(videoEntry?.thumbnail?.original_url) != null ||
    trimNonEmpty(videoEntry?.thumbnail?.asset_id) != null;
  const mediaHeightPx = hasMedia ? getAspectHeightPx(mediaWidthPx, 16, 9) : 0;
  const hasMeta = trimNonEmpty(tiktokEntity.author?.uniqueId) != null;
  const headerHeightPx = hasMeta
    ? SOCIAL_AUTHOR_HEADER_WITH_META_PX
    : SOCIAL_AUTHOR_HEADER_NO_META_PX;
  const description =
    tiktokEntity.description ||
    videoEntry?.thumbnail?.description ||
    "TikTok video";
  const collapsedLines = hasMedia
    ? SHRUNK_TEXT_LINES_WITH_MEDIA
    : SHRUNK_TEXT_LINES_WITHOUT_MEDIA;
  const textBody =
    displaySnippets.length > 0
      ? describeSnippets(displaySnippets)
      : {
          kind: "blocks" as const,
          blocks: [
            {
              text: description,
              preserveLineBreaks: true,
            },
          ],
          horizontalInsetPx: RESULT_CARD_TEXT_BODY_HORIZONTAL_INSET_PX,
        };
  const textResult = resolveTextBodyHeight({
    textBody,
    cardWidthPx,
    collapsedLineCount: collapsedLines,
  });
  return finalize({
    hasMedia,
    hasChildren: true,
    childrenHeightPx: headerHeightPx + textResult.heightPx,
    mediaHeightPx,
    exact: textResult.exact,
    isCompact: textResult.isOverflowing,
    reason: textResult.reason,
  });
};
