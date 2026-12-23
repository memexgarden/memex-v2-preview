import type {
  GridCardHeightInput,
  GridCardHeightResult,
} from "./grid-card-height-types";
import {
  INSTAGRAM_PROFILE_EMPTY_FOOTER_MARGIN_PX,
  INSTAGRAM_PROFILE_FOOTER_HEIGHT_PX,
  PROFILE_BANNER_GAP_PX,
  SOCIAL_AUTHOR_HEADER_NO_META_PX,
  SOCIAL_AUTHOR_HEADER_WITH_META_PX,
  SUBSTACK_PUB_HEADER_NO_URL_HEIGHT_PX,
  SUBSTACK_PUB_HEADER_WITH_URL_HEIGHT_PX,
  describePlainTextBody,
  getAspectHeightPx,
  resolveTextBodyHeight,
  trimNonEmpty,
} from "./grid-card-height-layout";
import type {
  InstagramProfileContentEntity,
  LinkedInCompanyContentEntity,
  LinkedInProfileContentEntity,
  RumbleChannelContentEntity,
  SubredditContentEntity,
  SubstackPublicationContentEntity,
  TwitterProfileContentEntity,
  YoutubeChannelContentEntity,
  YoutubeContentEntity,
} from "@app/common/features/page-interactions/types";
import type { PlainTextLinkOptions } from "../result-cards/utils/plain-text-segments";
import { RESULT_CARD_TEXT_BODY_HORIZONTAL_INSET_PX } from "../result-cards/utils/text-body-layout";
import { SHRUNK_TEXT_LINES_WITHOUT_MEDIA } from "../result-cards/constants";
import { buildLinkedInCompanyDescription } from "./grid-card-height-helpers";
import { getYoutubePrimaryThumbnailUrl } from "@app/common/features/core/utils/social-media/youtube-media";

/** Height models of the profile, channel and publication cards. */

/** Instagram profile cards. */
export const estimateInstagramProfileCardHeight = ({
  entity,
  cardWidthPx,
  displaySnippets,
  finalize,
}: GridCardHeightInput): GridCardHeightResult => {
  const profile = entity as InstagramProfileContentEntity;
  const hasMeta = trimNonEmpty(profile.author_handle) != null;
  const headerHeightPx = hasMeta
    ? SOCIAL_AUTHOR_HEADER_WITH_META_PX
    : SOCIAL_AUTHOR_HEADER_NO_META_PX;
  const hasFooter =
    profile.is_verified === true ||
    (Array.isArray(profile.bio_links) && profile.bio_links.length > 0);
  const textBody = describePlainTextBody({
    text: profile.description,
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
    childrenHeightPx:
      headerHeightPx +
      textResult.heightPx +
      (hasFooter
        ? INSTAGRAM_PROFILE_FOOTER_HEIGHT_PX
        : INSTAGRAM_PROFILE_EMPTY_FOOTER_MARGIN_PX),
    mediaHeightPx: 0,
    exact: textResult.exact,
    isCompact: textResult.isOverflowing,
    reason: textResult.reason,
  });
};

/** Rumble channel cards. */
export const estimateRumbleChannelCardHeight = ({
  entity,
  cardWidthPx,
  displaySnippets,
  finalize,
}: GridCardHeightInput): GridCardHeightResult => {
  const channel = entity as RumbleChannelContentEntity;
  const hasMeta = trimNonEmpty(channel.channel_path?.split("/").pop()) != null;
  const headerHeightPx = hasMeta
    ? SOCIAL_AUTHOR_HEADER_WITH_META_PX
    : SOCIAL_AUTHOR_HEADER_NO_META_PX;
  const textBody = describePlainTextBody({
    text: channel.description,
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

/** Profile and channel cards with an optional 3:1 banner. */
export const estimateProfileCardHeight = ({
  entity,
  cardWidthPx,
  displaySnippets,
  finalize,
}: GridCardHeightInput): GridCardHeightResult => {
  let rendersBannerWrapper = false;
  let hasBannerImage = false;
  let hasMeta = false;
  let description: string | undefined;
  let linkOptions: PlainTextLinkOptions | undefined;
  if (entity.type === "twitterProfile") {
    const profile = entity as TwitterProfileContentEntity;
    // TwitterProfileContent always passes a stored bannerUrl, so ProfileCardContent always renders the `mt-2` wrapper; the 3:1 image only stays mounted when a banner asset exists.
    rendersBannerWrapper = true;
    hasBannerImage = Boolean(
      Array.isArray(profile.media) &&
      profile.media.some((entry) => entry.type === "banner"),
    );
    hasMeta = trimNonEmpty(profile.author_handle) != null;
    description = profile.description;
    linkOptions = {
      urlMappings: profile.bio_links,
      displayLinksWithoutProtocol: true,
      autoLinkTwitterMentions: true,
    };
  } else if (entity.type === "youtubeChannel") {
    const channel = entity as YoutubeChannelContentEntity;
    const bannerAssetId = channel.media
      ?.find((entry) => entry.type === "banner")
      ?.asset_id?.trim();
    const bannerSourceUrl =
      channel.media
        ?.find((entry) => entry.type === "banner")
        ?.original_url?.trim() ||
      getYoutubePrimaryThumbnailUrl(channel as unknown as YoutubeContentEntity);
    rendersBannerWrapper = Boolean(bannerAssetId || bannerSourceUrl);
    hasBannerImage = rendersBannerWrapper;
    hasMeta = trimNonEmpty(channel.channel_handle) != null;
    description = channel.description;
  } else if (entity.type === "subreddit") {
    const sub = entity as SubredditContentEntity;
    const bannerEntry = Array.isArray(sub.media)
      ? sub.media.find((entry) => entry.type === "banner")
      : undefined;
    rendersBannerWrapper =
      trimNonEmpty(sub.subreddit_id) != null ||
      trimNonEmpty(bannerEntry?.original_url) != null;
    hasBannerImage =
      trimNonEmpty(bannerEntry?.original_url) != null ||
      trimNonEmpty(bannerEntry?.asset_id) != null;
    hasMeta = trimNonEmpty(sub.subreddit_name) != null;
    description = sub.description;
  } else if (entity.type === "linkedinProfile") {
    const profile = entity as LinkedInProfileContentEntity;
    rendersBannerWrapper = Boolean(
      profile.media?.find((entry) => entry.type === "banner"),
    );
    hasBannerImage = rendersBannerWrapper;
    hasMeta = trimNonEmpty(profile.author_handle) != null;
    description = profile.description;
  } else {
    const company = entity as LinkedInCompanyContentEntity;
    const banner = company.media?.find((entry) => entry.type === "banner");
    rendersBannerWrapper =
      trimNonEmpty(banner?.original_url ?? company.banner_url) != null;
    hasBannerImage = rendersBannerWrapper;
    hasMeta = Boolean(
      company.canonical_url || company.url || company.external_id,
    );
    description = buildLinkedInCompanyDescription(company);
  }
  const bannerWidthPx = Math.max(
    0,
    cardWidthPx - RESULT_CARD_TEXT_BODY_HORIZONTAL_INSET_PX,
  );
  const bannerHeightPx =
    (hasBannerImage ? getAspectHeightPx(bannerWidthPx, 3, 1) : 0) +
    (rendersBannerWrapper ? PROFILE_BANNER_GAP_PX : 0);
  const headerHeightPx = hasMeta
    ? SOCIAL_AUTHOR_HEADER_WITH_META_PX
    : SOCIAL_AUTHOR_HEADER_NO_META_PX;
  const textBody = describePlainTextBody({
    text: description,
    displaySnippets,
    preserveLineBreaks: true,
    linkOptions,
  });
  const textResult = resolveTextBodyHeight({
    textBody,
    cardWidthPx,
    collapsedLineCount: SHRUNK_TEXT_LINES_WITHOUT_MEDIA,
  });
  return finalize({
    hasMedia: false,
    hasChildren: true,
    childrenHeightPx: bannerHeightPx + headerHeightPx + textResult.heightPx,
    mediaHeightPx: 0,
    exact: textResult.exact,
    isCompact: textResult.isOverflowing,
    reason: textResult.reason,
  });
};

/** Substack publication cards. */
export const estimateSubstackPublicationCardHeight = ({
  entity,
  cardWidthPx,
  displaySnippets,
  finalize,
}: GridCardHeightInput): GridCardHeightResult => {
  const pub = entity as SubstackPublicationContentEntity;
  const hasPublicationUrl = trimNonEmpty(pub.feed_url || pub.site_url) != null;
  const headerHeightPx = hasPublicationUrl
    ? SUBSTACK_PUB_HEADER_WITH_URL_HEIGHT_PX
    : SUBSTACK_PUB_HEADER_NO_URL_HEIGHT_PX;
  const textBody = describePlainTextBody({
    text: pub.description,
    displaySnippets,
    preserveLineBreaks: false,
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
