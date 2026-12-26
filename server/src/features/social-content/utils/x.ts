import { Effect } from "effect";
import type { TwitterProfileBioLink } from "@app/common/features/page-interactions/types";
import type {
  TwitterAuthenticatedUserProfile,
  TwitterServiceInterface,
} from "../../twitter/types";
import { attemptSync } from "../../core/utils/attempt";
import type { DirectTwitterServiceInterface } from "../../twitter/services/types";
import { SocialContentProviderError } from "./provider-config";
import type { AcquireSocialContentEffect } from "../types";
import {
  asRecord,
  asArray,
  asNumber,
  firstValue,
  firstString,
  extractProviderPost,
  normalizeMediaEntries,
  xPostUrl,
} from "./payload-helpers";

function toTwitterTweetPayload(payload: unknown, tweetId: string): unknown {
  const twitter = asRecord(firstValue(payload, ["twitter"]));
  if (twitter) {
    const core = asRecord(twitter.core) ?? {};
    const userResult = asRecord(core.user_result);
    const user = asRecord(userResult?.result);
    const userLegacy = asRecord(user?.legacy) ?? {};
    const normalizedUserResult = userResult
      ? {
          ...userResult,
          ...(user
            ? {
                result: {
                  ...user,
                  core: {
                    ...(asRecord(user.core) ?? {}),
                    name: firstString(user, ["core.name", "legacy.name"]),
                    screen_name: firstString(user, [
                      "core.screen_name",
                      "legacy.screen_name",
                    ]),
                  },
                  legacy: userLegacy,
                },
              }
            : {}),
        }
      : undefined;
    return {
      result: {
        tweetResult: {
          result: {
            ...twitter,
            core: {
              ...core,
              ...(normalizedUserResult
                ? { user_results: normalizedUserResult }
                : {}),
            },
          },
        },
      },
    };
  }
  const source = extractProviderPost(payload) ?? asRecord(payload) ?? {};
  const content = asRecord(source.content) ?? {};
  const author =
    asRecord(firstValue(source, ["author", "user", "owner"])) ?? {};
  const authorHandle =
    firstString(author, ["username", "handle", "screen_name"]) ?? "unknown";
  const authorName =
    firstString(author, ["name", "full_name", "display_name"]) ?? authorHandle;
  const contentMediaValue = firstValue(content, ["media_urls", "mediaUrls"]);
  const contentMediaEntries = Array.isArray(contentMediaValue)
    ? contentMediaValue
    : contentMediaValue != null
      ? [contentMediaValue]
      : [];
  const media = [
    ...normalizeMediaEntries(source),
    ...contentMediaEntries.map((url) => ({ type: "photo", url })),
  ].flatMap((entry) => {
    const url = firstString(entry, [
      "url",
      "media_url",
      "media_url_https",
      "src",
      "thumbnail_url",
    ]);
    if (!url) {
      return [];
    }
    const videoUrl = firstString(entry, [
      "video_url",
      "play_url",
      "download_url",
      "url",
    ]);
    const isVideo =
      firstString(entry, ["kind", "type", "media_type"])?.toLowerCase() ===
        "video" || !!firstString(entry, ["video_url", "play_url"]);
    return [
      isVideo
        ? {
            type: "video",
            media_url_https:
              firstString(entry, ["thumbnail_url", "thumb"]) ?? url,
            video_info: {
              duration_millis:
                (asNumber(
                  firstValue(entry, ["duration_ms", "durationMillis"]),
                ) ??
                  0) ||
                undefined,
              variants: videoUrl
                ? [
                    {
                      content_type: "video/mp4",
                      url: videoUrl,
                    },
                  ]
                : [],
            },
          }
        : { type: "photo", media_url_https: url },
    ];
  });
  const links = asArray(
    firstValue(source, ["links", "urls", "entities.urls"]),
  ).flatMap((entry) => {
    const expandedUrl =
      typeof entry === "string"
        ? entry
        : firstString(entry, ["expanded_url", "url"]);
    if (!expandedUrl) {
      return [];
    }
    if (typeof entry === "string") {
      return [{ expanded_url: expandedUrl, url: expandedUrl }];
    }
    const record = asRecord(entry);
    return [
      {
        ...(record ?? {}),
        expanded_url: expandedUrl,
        url: firstString(entry, ["url"]) ?? expandedUrl,
      },
    ];
  });
  const quotedReference = asArray(
    firstValue(source, ["references", "referenced_posts", "referenced_tweets"]),
  )
    .map(asRecord)
    .find(
      (reference) =>
        reference != null && firstString(reference, ["type"]) === "quoted",
    );
  const quotedTweetId = quotedReference
    ? firstString(quotedReference, ["id"])
    : undefined;

  return {
    result: {
      tweetResult: {
        result: {
          rest_id: firstString(source, ["id", "tweet_id"]) ?? tweetId,
          legacy: {
            full_text:
              firstString(content, ["text", "full_text", "caption"]) ??
              firstString(source, [
                "text",
                "full_text",
                "content",
                "caption",
              ]) ??
              "",
            created_at: firstString(source, [
              "created_at",
              "published_at",
              "timestamp",
              "date",
            ]),
            ...(quotedTweetId ? { quoted_status_id_str: quotedTweetId } : {}),
            extended_entities: { media },
            entities: { media, urls: links },
          },
          core: {
            user_results: {
              result: {
                rest_id: firstString(author, ["id", "user_id"]) ?? authorHandle,
                core: {
                  name: authorName,
                  screen_name: authorHandle,
                },
              },
            },
          },
        },
      },
    },
  };
}

function getTwitterProfileBioLinks(
  profile: Record<string, unknown>,
): TwitterProfileBioLink[] {
  return asArray(
    firstValue(profile, [
      "links",
      "bio_links",
      "entities.description.urls",
      "entities.url.urls",
    ]),
  ).flatMap((entry) => {
    const expandedUrl =
      typeof entry === "string"
        ? entry
        : firstString(entry, ["expanded_url", "url"]);
    if (!expandedUrl) {
      return [];
    }
    const shortUrl =
      typeof entry === "string"
        ? entry
        : (firstString(entry, ["short_url", "url"]) ?? expandedUrl);
    return [{ short_url: shortUrl, expanded_url: expandedUrl }];
  });
}

function toAuthenticatedTwitterProfile(
  payload: unknown,
): TwitterAuthenticatedUserProfile {
  const profile =
    asRecord(firstValue(payload, ["profile", "user", "author"])) ??
    asRecord(payload);
  if (!profile) {
    throw new SocialContentProviderError({
      code: "invalid_response",
      message: "Provider response is missing an X profile",
    });
  }
  const username = firstString(profile, ["username", "handle", "screen_name"]);
  return {
    id: firstString(profile, ["id", "user_id"]) ?? username ?? "unknown",
    name: firstString(profile, ["name", "full_name", "display_name"]) ?? null,
    username: username ?? null,
    description:
      firstString(profile, ["description", "bio", "biography"]) ?? null,
    bioLinks: getTwitterProfileBioLinks(profile),
    profileImageUrl:
      firstString(profile, [
        "profile_image_url",
        "avatar_url",
        "avatar.url",
        "avatar",
      ]) ?? null,
    profileBannerUrl:
      firstString(profile, [
        "profile_banner_url",
        "banner_url",
        "banner.url",
      ]) ?? null,
  };
}

export function wrapTwitterService({
  acquire,
  direct,
  xApiBearerToken,
}: {
  acquire: AcquireSocialContentEffect;
  direct: DirectTwitterServiceInterface;
  xApiBearerToken?: string;
}): TwitterServiceInterface {
  const acquireProfile = (
    input: Record<string, string>,
    bearerToken = xApiBearerToken,
  ) =>
    acquire("x-profile", input, { upstreamBearerToken: bearerToken }).pipe(
      Effect.flatMap((payload) =>
        attemptSync(() => toAuthenticatedTwitterProfile(payload)),
      ),
    );
  return {
    fetchBroadcast: (broadcastId) => direct.fetchBroadcastEffect(broadcastId),
    fetchTweet: (tweetId, options) =>
      options?.provider === "rapidapi"
        ? direct.fetchTweetEffect(tweetId, { provider: "rapidapi" })
        : attemptSync(() => xPostUrl(tweetId)).pipe(
            Effect.flatMap((url) =>
              acquire(
                "x-post",
                { url },
                {
                  upstreamBearerToken: options?.bearerToken ?? xApiBearerToken,
                },
              ),
            ),
            Effect.flatMap((payload) =>
              attemptSync(() => toTwitterTweetPayload(payload, tweetId)),
            ),
          ),
    resolveTcoUrl: (url) => direct.resolveTcoUrlEffect(url),
    fetchPublicXUserProfileByUsername: (username, options) =>
      options?.provider === "rapidapi"
        ? direct.fetchPublicXUserProfileByUsernameEffect(username, {
            provider: "rapidapi",
          })
        : acquireProfile({ handle: username }, options?.bearerToken),
    fetchPublicXUserProfileByUserId: (userId, options) =>
      acquireProfile({ userId }, options?.bearerToken),
    fetchAuthenticatedUserProfile: ({ accessToken }) =>
      acquire(
        "x-authenticated-profile",
        {},
        { upstreamBearerToken: accessToken },
      ).pipe(
        Effect.flatMap((payload) =>
          attemptSync(() => toAuthenticatedTwitterProfile(payload)),
        ),
      ),
    fetchRemoteImageAsset: (sourceUrl) =>
      direct.fetchRemoteImageAssetEffect(sourceUrl),
  };
}
