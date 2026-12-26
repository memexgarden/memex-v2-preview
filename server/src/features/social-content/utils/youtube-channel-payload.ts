import type { YoutubeChannelInfo } from "~/features/youtube/types";
import { SocialContentProviderError } from "./provider-config";
import {
  asRecord,
  asArray,
  asString,
  asCompactNumber,
  normalizeProviderUrl,
  firstValue,
  firstString,
  youtubeVideoIdFromUrl,
  normalizeMediaEntries,
} from "./payload-helpers";

export function youtubeChannelInput(
  channelIdentifier: string,
): Record<string, string> {
  const value = channelIdentifier.trim();
  if (/^UC[A-Za-z0-9_-]{20,}$/.test(value)) {
    return { channelId: value };
  }
  if (/^@[A-Za-z0-9._-]+$/.test(value)) {
    return { handle: value };
  }
  try {
    const url = new URL(value);
    const parts = url.pathname.split("/").filter(Boolean);
    if (parts[0] === "channel" && parts[1]) {
      return { channelId: parts[1] };
    }
    if (parts[0]?.startsWith("@")) {
      return { handle: parts[0] };
    }
    return {};
  } catch {
    return { handle: value };
  }
}

export function normalizeYoutubeChannel(payload: unknown): YoutubeChannelInfo {
  const profile =
    asRecord(
      firstValue(payload, ["youtube", "author", "channel", "profile"]),
    ) ?? asRecord(payload);
  if (!profile) {
    throw new SocialContentProviderError({
      code: "invalid_response",
      message: "Provider response is missing a YouTube channel",
    });
  }
  const extension = asRecord(profile.ext) ?? {};
  const id = firstString(profile, ["id", "channel_id", "channelId"]);
  if (!id) {
    throw new SocialContentProviderError({
      code: "invalid_response",
      message: "Provider response is missing a YouTube channel id",
    });
  }
  const avatarUrl = normalizeProviderUrl(
    firstString(profile, ["avatar_url", "avatar.url", "profile_picture_url"]) ??
      asArray(profile.avatar)
        .map((entry) => firstString(entry, ["url", "src"]))
        .findLast(Boolean),
  );
  const bannerUrl = normalizeProviderUrl(
    firstString(profile, ["banner_url", "banner.url", "cover_url"]) ??
      asArray(profile.banner)
        .map((entry) => firstString(entry, ["url", "src"]))
        .findLast(Boolean),
  );
  return {
    id,
    title: firstString(profile, ["display_name", "name", "title", "username"]),
    description: firstString(profile, ["bio", "description"]),
    channelHandle: firstString(profile, [
      "username",
      "handle",
      "channel_handle",
    ]),
    country:
      firstString(profile, ["country", "country_code", "countryCode"]) ??
      firstString(extension, ["country", "country_code", "countryCode"]),
    avatarUrl,
    avatar: avatarUrl ? [{ url: avatarUrl }] : undefined,
    banner: bannerUrl ? [{ url: bannerUrl }] : undefined,
    videosCount: asCompactNumber(
      firstValue(profile, [
        "videoCount",
        "videosCount",
        "video_count",
        "videos_count",
        "ext.videos",
        "ext.video_count",
        "ext.videos_count",
        "ext.posts",
      ]),
    ),
    subscriberCount: asCompactNumber(
      firstValue(profile, [
        "subscriberCount",
        "subscriber_count",
        "subscribers",
        "followers",
        "ext.subscribers",
        "ext.subscriber_count",
        "ext.subscriberCount",
        "ext.followers",
      ]),
    ),
  };
}
