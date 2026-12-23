import type {
  RedditComment,
  RedditContentEntity,
} from "@app/common/features/page-interactions/types";
import { normalizeRedditMediaEntries } from "@app/common/features/core/utils/social-media/reddit-media";
import { decodeHTML } from "@app/common/features/core/utils/html-utils";
import type {
  Reddit3PostResponse,
  Reddit3RateLimitInfo,
  UnsavedRedditContentEntity,
} from "../types";
import { firstNonEmptyString } from "./subreddit-mapping";

const VIDEO_THUMBNAIL_PLACEHOLDERS = new Set([
  "",
  "self",
  "default",
  "nsfw",
  "spoiler",
  "image",
]);

function parseRateLimitHeader(value: string | null): number | undefined {
  if (!value) {
    return undefined;
  }

  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function normalizeVideoPreviewUrl(thumbnail?: string): string | undefined {
  if (!thumbnail) {
    return undefined;
  }

  const normalized = thumbnail.trim();
  if (!normalized || VIDEO_THUMBNAIL_PLACEHOLDERS.has(normalized)) {
    return undefined;
  }

  return normalized;
}

function isImageLikeUrl(url: string | undefined): url is string {
  if (!url?.trim()) {
    return false;
  }

  try {
    const parsed = new URL(url);
    if (
      parsed.hostname === "i.redd.it" ||
      parsed.hostname === "preview.redd.it"
    ) {
      return true;
    }

    return /\.(png|jpe?g|gif|webp|bmp|svg|avif)$/i.test(parsed.pathname);
  } catch {
    return false;
  }
}

function normalizeMediaUrl(url: string | undefined): string | undefined {
  if (!url) {
    return undefined;
  }

  const normalized = decodeHTML(url).trim();
  return normalized.length > 0 ? normalized : undefined;
}

function pushUniqueUrl(urls: string[], url: string): void {
  if (!urls.includes(url)) {
    urls.push(url);
  }
}

function normalizeRedditCommentText(text: unknown): string {
  if (typeof text !== "string") {
    return "";
  }

  return decodeHTML(text).replace(/\r\n/g, "\n").trim();
}

function mapReddit3Comment(
  comment: Reddit3PostResponse["body"]["post_comments"][number],
): RedditComment | null {
  const text = normalizeRedditCommentText(
    comment.content ?? comment.body ?? comment.text,
  );
  if (!text) {
    return null;
  }

  const replies = (Array.isArray(comment.replies) ? comment.replies : [])
    .map(mapReddit3Comment)
    .filter((reply): reply is RedditComment => reply != null);
  const score = comment.score ?? comment.up_votes;
  const createdUtc = comment.created_utc ?? comment.created;

  return {
    id: comment.id,
    author_name: comment.author_name ?? comment.author ?? "[deleted]",
    text,
    ...(typeof score === "number" && { score }),
    ...(typeof createdUtc === "number" && { created_utc: createdUtc }),
    replies,
  };
}

export function parseReddit3RateLimitInfo(
  headers: Headers,
): Reddit3RateLimitInfo {
  return {
    requestsLimit: parseRateLimitHeader(
      headers.get("x-ratelimit-requests-limit"),
    ),
    requestsRemaining: parseRateLimitHeader(
      headers.get("x-ratelimit-requests-remaining"),
    ),
    requestsReset: parseRateLimitHeader(
      headers.get("x-ratelimit-requests-reset"),
    ),
  };
}

export function mapReddit3PostToEntity(
  response: Reddit3PostResponse,
): UnsavedRedditContentEntity {
  const post = response.body?.post;
  if (!post) {
    throw new Error("Reddit3 post not found or invalid response structure");
  }
  if (!post.id) {
    throw new Error("Reddit3 post response did not include post id");
  }

  const subredditName = firstNonEmptyString(post.subreddit);
  if (!subredditName) {
    throw new Error("Reddit3 post response did not include subreddit name");
  }

  const authorName =
    firstNonEmptyString(post.author, post.author_name) ?? "[deleted]";

  const videoUrl =
    post.secure_media?.reddit_video?.fallback_url ??
    post.media?.reddit_video?.fallback_url;
  const videoAudioUrl =
    post.secure_media?.reddit_video?.hls_url ??
    post.media?.reddit_video?.hls_url;
  const videoDuration =
    post.secure_media?.reddit_video?.duration ??
    post.media?.reddit_video?.duration;
  const directImageUrl = normalizeMediaUrl(
    post.url_overridden_by_dest ?? post.url,
  );
  let previewUrl = normalizeVideoPreviewUrl(post.thumbnail);
  const mediaUrls: string[] = [];
  const comments = response.body.post_comments
    .map(mapReddit3Comment)
    .filter((comment): comment is RedditComment => comment != null);
  const totalComments =
    response.meta?.totalComments ?? response.meta?.total_comments;

  if (!post.is_self && !post.is_video && isImageLikeUrl(directImageUrl)) {
    pushUniqueUrl(mediaUrls, directImageUrl);
  }

  if (post.preview?.images) {
    post.preview.images.forEach((image, index) => {
      const imageUrl = normalizeMediaUrl(image.source?.url);
      if (!imageUrl) {
        return;
      }

      if (videoUrl && index === 0) {
        if (!previewUrl) {
          previewUrl = imageUrl;
        }
      } else if (!videoUrl || imageUrl !== previewUrl) {
        pushUniqueUrl(mediaUrls, imageUrl);
      }
    });
  }

  if (post.media_metadata) {
    for (const media of Object.values(post.media_metadata)) {
      const mediaUrl = normalizeMediaUrl(media.s?.u);
      if (!mediaUrl) {
        continue;
      }
      pushUniqueUrl(mediaUrls, mediaUrl);
    }
  }

  const legacyVideos = videoUrl
    ? [
        {
          url: videoUrl,
          ...(videoAudioUrl ? { audio_url: videoAudioUrl } : {}),
          ...(previewUrl && { preview_url: previewUrl }),
          ...(typeof videoDuration === "number"
            ? { duration: videoDuration }
            : {}),
        },
      ]
    : [];
  const media: RedditContentEntity["media"] = normalizeRedditMediaEntries({
    media_urls: mediaUrls,
    videos: legacyVideos,
  });

  return {
    id: `reddit:${subredditName}:${post.id}`,
    type: "reddit",
    external_id: `reddit:${subredditName}:${post.id}`,
    title: post.title ?? "",
    text: firstNonEmptyString(post.selftext, post.body, post.text) ?? "",
    author_name: authorName,
    author_handle: `u/${authorName}`,
    media,
    permalink: post.permalink ?? `/r/${subredditName}/comments/${post.id}/`,
    subreddit_id: post.subreddit_id,
    subreddit_name: subredditName,
    comment_count:
      typeof totalComments === "number" ? totalComments : comments.length,
    ...(typeof post.created_utc === "number"
      ? { published_at: post.created_utc * 1000 }
      : {}),
    comments,
    tag_ids: [],
  };
}
