import type {
  BannerMediaEntry,
  SubredditContentEntity,
} from "@app/common/features/page-interactions/types";
import { decodeHTML } from "@app/common/utils/html-utils";
import type {
  RedditSubredditInfoResponse,
  UnsavedSubredditContentEntity,
} from "../types";

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }

  return value as Record<string, unknown>;
}

function toTrimmedString(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const normalized = decodeHTML(value).trim();
  return normalized.length > 0 ? normalized : undefined;
}

function toFiniteNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string") {
    const parsed = Number.parseFloat(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return undefined;
}

export function firstNonEmptyString(...values: unknown[]): string | undefined {
  for (const value of values) {
    const normalized = toTrimmedString(value);
    if (normalized) {
      return normalized;
    }
  }
  return undefined;
}

function normalizeSubredditName(name: string): string {
  return name.trim().replace(/^r\//i, "");
}

function toSubredditMedia(params: {
  subredditId: string;
  avatarUrl?: string;
  bannerUrl?: string;
}): NonNullable<SubredditContentEntity["media"]> {
  const media: NonNullable<SubredditContentEntity["media"]> = [];

  if (params.avatarUrl) {
    media.push({
      type: "avatar",
      asset_id: params.subredditId,
      original_url: params.avatarUrl,
    });
  }
  if (params.bannerUrl) {
    media.push({
      type: "banner",
      asset_id: params.subredditId,
      original_url: params.bannerUrl,
    } as BannerMediaEntry);
  }

  return media;
}

function stripRedditProfileImageQueryString(
  value: string | undefined,
): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) {
    return undefined;
  }

  const normalizedInput = trimmed.startsWith("//")
    ? `https:${trimmed}`
    : trimmed;
  try {
    const url = new URL(normalizedInput);
    url.search = "";
    return url.toString();
  } catch {
    return normalizedInput.split("?")[0] || undefined;
  }
}

function getSubredditInfoData(
  response: RedditSubredditInfoResponse,
): Record<string, unknown> | null {
  const body = asRecord(response.body);
  const candidates = [
    asRecord(body?.data),
    asRecord(response.data),
    asRecord(response.subreddit),
    asRecord(body?.subreddit),
    body,
  ];

  return (
    candidates.find((candidate) =>
      Boolean(
        candidate &&
        (firstNonEmptyString(
          candidate.display_name,
          candidate.displayName,
          candidate.subreddit_name,
          candidate.subreddit,
        ) ||
          firstNonEmptyString(
            candidate.title,
            candidate.public_description,
            candidate.description,
          )),
      ),
    ) ?? null
  );
}

export function mapSubredditAboutToEntity(
  response: RedditSubredditInfoResponse,
  options?: { subredditName?: string },
): UnsavedSubredditContentEntity {
  const data = getSubredditInfoData(response);
  if (!data) {
    throw new Error(
      "Reddit3 subreddit response did not include subreddit info payload",
    );
  }

  const displayName = firstNonEmptyString(
    data.display_name,
    data.displayName,
    data.display_name_prefixed,
    data.subreddit_name,
    data.subreddit,
    options?.subredditName,
  );
  if (!displayName) {
    throw new Error("Reddit3 subreddit response did not include display_name");
  }

  const subredditName = displayName.replace(/^r\//i, "");
  const subredditId =
    firstNonEmptyString(data.name, data.subreddit_id, data.id) ??
    `t5_${subredditName.toLowerCase()}`;
  const title =
    firstNonEmptyString(data.title, data.display_name_prefixed) ??
    subredditName;
  const description = firstNonEmptyString(
    data.public_description,
    data.description,
    data.desc,
  );
  const avatarUrl = stripRedditProfileImageQueryString(
    firstNonEmptyString(data.icon_img, data.community_icon),
  );
  const bannerUrl = stripRedditProfileImageQueryString(
    firstNonEmptyString(
      data.banner_background_image,
      data.banner_img,
      data.mobile_banner_image,
      data.header_img,
    ),
  );

  return {
    id: `subreddit:${subredditName.toLowerCase()}`,
    type: "subreddit",
    external_id: `subreddit:${subredditName.toLowerCase()}`,
    subreddit_id: subredditId,
    subreddit_name: subredditName,
    title,
    ...(description ? { description } : {}),
    ...(toFiniteNumber(data.subscribers) != null
      ? { subscribers: toFiniteNumber(data.subscribers)! }
      : {}),
    ...(toFiniteNumber(data.active_user_count) != null
      ? { active_user_count: toFiniteNumber(data.active_user_count)! }
      : {}),
    url: `https://www.reddit.com/r/${subredditName}/`,
    media: toSubredditMedia({
      subredditId,
      avatarUrl,
      bannerUrl,
    }),
    tag_ids: [],
  };
}
