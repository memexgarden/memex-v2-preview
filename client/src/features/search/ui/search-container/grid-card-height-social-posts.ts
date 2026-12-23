import {
  BODY_FONT,
  IMAGE_CARD_FIXED_MEDIA_HEIGHT_PX,
  QUOTED_TWEET_LOADING_MIN_HEIGHT_PX,
  SOCIAL_AUTHOR_HEADER_NO_META_PX,
  SOCIAL_AUTHOR_HEADER_WITH_META_PX,
  SOCIAL_MEDIA_AND_QUOTE_GAP_PX,
  SOCIAL_TITLE_MARGIN_TOP_PX,
  describePlainTextBody,
  describeSnippets,
  estimateTweetTextLineCount,
  getAspectHeightPx,
  getTweetDisplayText,
  hasMediaPreviewEntries,
  resolveTextBodyHeight,
  trimNonEmpty,
} from "./grid-card-height-layout";
import type {
  FacebookContentEntity,
  InstagramContentEntity,
  LinkedInContentEntity,
  RedditContentEntity,
  TweetContentEntity,
} from "@app/common/features/page-interactions/types";
import type {
  GridCardHeightInput,
  GridCardHeightResult,
} from "./grid-card-height-types";
import {
  RESULT_CARD_BODY_LINE_HEIGHT_PX,
  RESULT_CARD_TEXT_BODY_HORIZONTAL_INSET_PX,
  type ResultCardTextBodyLayout,
  measureCustomTextBlockHeightPx,
} from "../result-cards/utils/text-body-layout";
import {
  SHRUNK_TEXT_LINES_WITHOUT_MEDIA,
  SHRUNK_TEXT_LINES_WITH_MEDIA,
} from "../result-cards/constants";
import { describeMarkdownBody } from "./grid-card-height-helpers";
import { normalizeInstagramMediaEntries } from "@/features/core/utils/social-media/instagram-media";
import { normalizeRedditMediaEntries } from "@app/common/features/core/utils/social-media/reddit-media";
import { normalizeTwitterMediaEntries } from "@app/common/features/core/utils/social-media/twitter-media";

/** Height models of the social post cards: tweets, Reddit, Facebook, Instagram and LinkedIn posts. */

/** Tweet, Reddit post and Facebook post cards. */
export const estimateSocialPostCardHeight = ({
  entity,
  context,
  cardWidthPx,
  mediaWidthPx,
  displaySnippets,
  finalize,
}: GridCardHeightInput): GridCardHeightResult => {
  const isTwitter = entity.type === "twitter";
  const isReddit = entity.type === "reddit";
  const isFacebook = entity.type === "facebook";
  const mediaEntries = isTwitter
    ? normalizeTwitterMediaEntries((entity as TweetContentEntity).media)
    : isReddit
      ? normalizeRedditMediaEntries(entity as RedditContentEntity)
      : Array.isArray((entity as FacebookContentEntity).media)
        ? (entity as FacebookContentEntity).media!
        : [];
  const hasDirectMedia = hasMediaPreviewEntries(mediaEntries);
  const quotedTweetId = isTwitter
    ? trimNonEmpty((entity as TweetContentEntity).quote_tweet)
    : undefined;
  const hasQuotedTweet = quotedTweetId != null;
  const resolvedQuotedTweet =
    hasQuotedTweet &&
    context.contentEntitiesById?.[quotedTweetId]?.type === "twitter"
      ? context.contentEntitiesById[quotedTweetId]
      : undefined;
  const directMediaHeightPx = hasDirectMedia
    ? getAspectHeightPx(mediaWidthPx, 16, 9)
    : 0;
  const quotedTweetHeightPx = hasQuotedTweet
    ? resolvedQuotedTweet != null
      ? Math.round(getAspectHeightPx(mediaWidthPx, 16, 9))
      : Math.max(
          QUOTED_TWEET_LOADING_MIN_HEIGHT_PX,
          getAspectHeightPx(mediaWidthPx, 16, 9),
        )
    : 0;
  const hasMedia = hasDirectMedia || hasQuotedTweet;
  const mediaHeightPx =
    directMediaHeightPx +
    quotedTweetHeightPx +
    (hasDirectMedia && hasQuotedTweet ? SOCIAL_MEDIA_AND_QUOTE_GAP_PX : 0);
  const socialEntity = entity as
    TweetContentEntity | RedditContentEntity | FacebookContentEntity;
  const hasMeta = isTwitter
    ? trimNonEmpty(socialEntity.author_handle) != null ||
      (typeof (socialEntity as TweetContentEntity).published_at === "number" &&
        Number.isFinite((socialEntity as TweetContentEntity).published_at))
    : isReddit
      ? trimNonEmpty((socialEntity as RedditContentEntity).subreddit_name) !=
          null || trimNonEmpty(socialEntity.author_handle) != null
      : trimNonEmpty(socialEntity.author_handle) != null;
  const headerHeightPx = hasMeta
    ? SOCIAL_AUTHOR_HEADER_WITH_META_PX
    : SOCIAL_AUTHOR_HEADER_NO_META_PX;
  const redditTitle = isReddit
    ? trimNonEmpty((socialEntity as RedditContentEntity).title)
    : undefined;
  const redditTitleHeightPx = redditTitle
    ? SOCIAL_TITLE_MARGIN_TOP_PX +
      measureCustomTextBlockHeightPx({
        text: redditTitle,
        widthPx: cardWidthPx - RESULT_CARD_TEXT_BODY_HORIZONTAL_INSET_PX,
        font: BODY_FONT,
        lineHeightPx: RESULT_CARD_BODY_LINE_HEIGHT_PX,
        preserveLineBreaks: false,
      }).heightPx
    : 0;
  const collapsedLines = hasMedia
    ? SHRUNK_TEXT_LINES_WITH_MEDIA
    : SHRUNK_TEXT_LINES_WITHOUT_MEDIA;
  const cleanText = isTwitter
    ? getTweetDisplayText(socialEntity as TweetContentEntity)
    : socialEntity.text || "";
  const isClampedWhenCollapsed =
    !isTwitter || estimateTweetTextLineCount(cleanText) > collapsedLines;
  let textBody: ResultCardTextBodyLayout | null;
  if (displaySnippets.length > 0) {
    textBody = describeSnippets(displaySnippets);
  } else if (!cleanText) {
    textBody = { kind: "never-clamped" };
  } else if (isFacebook) {
    textBody = describePlainTextBody({
      text: cleanText,
      displaySnippets: [],
      preserveLineBreaks: true,
    });
  } else {
    textBody = describeMarkdownBody({
      text: cleanText,
      preserveLineBreaks: isTwitter,
      flattenParagraphs: isClampedWhenCollapsed,
    });
  }
  const effectiveCollapsedLines = isClampedWhenCollapsed
    ? collapsedLines
    : undefined;
  const textResult = resolveTextBodyHeight({
    textBody,
    cardWidthPx,
    collapsedLineCount: effectiveCollapsedLines,
  });
  return finalize({
    hasMedia,
    hasChildren: true,
    childrenHeightPx:
      headerHeightPx + redditTitleHeightPx + textResult.heightPx,
    mediaHeightPx,
    exact: textResult.exact,
    isCompact: textResult.isOverflowing,
    reason: textResult.reason,
  });
};

/** Instagram post cards. */
export const estimateInstagramCardHeight = ({
  entity,
  cardWidthPx,
  mediaWidthPx,
  displaySnippets,
  finalize,
}: GridCardHeightInput): GridCardHeightResult => {
  const igEntity = entity as InstagramContentEntity;
  const hasCarousel = hasMediaPreviewEntries(
    normalizeInstagramMediaEntries(igEntity),
  );
  const hasMeta = trimNonEmpty(igEntity.author_handle) != null;
  const headerHeightPx = hasMeta
    ? SOCIAL_AUTHOR_HEADER_WITH_META_PX
    : SOCIAL_AUTHOR_HEADER_NO_META_PX;
  if (hasCarousel) {
    return finalize({
      hasMedia: true,
      hasChildren: true,
      childrenHeightPx: headerHeightPx,
      mediaHeightPx: getAspectHeightPx(mediaWidthPx, 16, 9),
      exact: true,
    });
  }
  const textBody = describePlainTextBody({
    text: trimNonEmpty(igEntity.caption),
    displaySnippets,
    preserveLineBreaks: true,
  });
  const textResult = resolveTextBodyHeight({
    textBody,
    cardWidthPx,
    collapsedLineCount: SHRUNK_TEXT_LINES_WITHOUT_MEDIA,
  });
  return finalize({
    hasMedia: false,
    hasChildren: true,
    childrenHeightPx: headerHeightPx + textResult.heightPx,
    mediaHeightPx: 0,
    exact: textResult.exact,
    isCompact: textResult.isOverflowing,
    reason: textResult.reason,
  });
};

/** LinkedIn post cards. */
export const estimateLinkedInCardHeight = ({
  entity,
  context,
  cardWidthPx,
  mediaWidthPx,
  displaySnippets,
  finalize,
}: GridCardHeightInput): GridCardHeightResult => {
  const liEntity = entity as LinkedInContentEntity;
  const hasQuotePost = trimNonEmpty(liEntity.quote_post) != null;
  if (hasQuotePost) {
    return finalize({
      hasMedia: true,
      hasChildren: true,
      childrenHeightPx:
        SOCIAL_AUTHOR_HEADER_WITH_META_PX +
        SHRUNK_TEXT_LINES_WITH_MEDIA * RESULT_CARD_BODY_LINE_HEIGHT_PX,
      mediaHeightPx: getAspectHeightPx(mediaWidthPx, 16, 9),
      exact: false,
      reason: "linkedin-quoted-post",
    });
  }
  const hasMediaEntries = hasMediaPreviewEntries(
    Array.isArray(liEntity.media) ? liEntity.media : [],
  );
  const hasFallbackDownloadImage =
    !hasMediaEntries &&
    trimNonEmpty(context.userId ?? context.currentUserId) != null;
  const hasMedia = hasMediaEntries || hasFallbackDownloadImage;
  const mediaHeightPx = hasMediaEntries
    ? getAspectHeightPx(mediaWidthPx, 16, 9)
    : hasFallbackDownloadImage
      ? IMAGE_CARD_FIXED_MEDIA_HEIGHT_PX
      : 0;
  const hasMeta =
    trimNonEmpty(liEntity.author_handle) != null ||
    (typeof liEntity.published_at === "number" &&
      Number.isFinite(liEntity.published_at));
  const headerHeightPx = hasMeta
    ? SOCIAL_AUTHOR_HEADER_WITH_META_PX
    : SOCIAL_AUTHOR_HEADER_NO_META_PX;
  const collapsedLines = hasMedia
    ? SHRUNK_TEXT_LINES_WITH_MEDIA
    : SHRUNK_TEXT_LINES_WITHOUT_MEDIA;
  const textBody = describePlainTextBody({
    text: liEntity.text,
    displaySnippets,
    preserveLineBreaks: true,
  });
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
