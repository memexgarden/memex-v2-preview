import type {
  RedditFetchResponse,
  FetchRedditPostByUrlResult,
  FetchSubredditByNameResult,
  Reddit3PostResponse,
  Reddit60SubredditAboutResponse,
  RedditServiceInterface,
} from "../../reddit/types";
import { mapSubredditAboutToEntity } from "../../reddit/utils/subreddit-mapping";
import {
  mapReddit3PostToEntity,
  parseReddit3RateLimitInfo,
} from "../../reddit/utils/reddit-post-mapping";
import { loadRedditFixture } from "../../reddit/testing/fixtures";
import {
  ONE_PIXEL_GIF_DATA_URL,
  ONE_PIXEL_PNG_BYTES,
} from "./test-service-images";

const DEFAULT_REDDIT_RATE_LIMIT_HEADERS = {
  "x-ratelimit-requests-limit": "100",
  "x-ratelimit-requests-remaining": "42",
  "x-ratelimit-requests-reset": "450145",
};

export type TestRedditServiceOptions = {
  postsByUrl?: Record<string, FetchRedditPostByUrlResult>;
  postsByPermalink?: Record<string, RedditFetchResponse>;
  subredditsByName?: Record<string, FetchSubredditByNameResult>;
  shareUrlRedirects?: Record<string, string>;
  fetchPostByUrl?: (url: string) => Promise<FetchRedditPostByUrlResult>;
  fetchRedditPost?: (permalink: string) => Promise<RedditFetchResponse>;
  fetchSubredditByName?: (name: string) => Promise<FetchSubredditByNameResult>;
  resolveShareUrl?: (url: string) => Promise<string>;
};

function buildDefaultRedditBody(url: string): Reddit3PostResponse {
  const parsed = new URL(url);
  const pathParts = parsed.pathname.split("/").filter(Boolean);
  const subreddit = pathParts[1] ?? "test";
  const postId = pathParts[3] ?? "test-post";

  return {
    meta: {
      version: "test",
      status: 200,
      copywrite: "test",
      totalComments: 0,
    },
    body: {
      post: {
        id: postId,
        subreddit,
        title: `Test Reddit post ${postId}`,
        selftext: `Test reddit body for ${postId}`,
        author: "test_reddit_author",
        permalink: `/r/${subreddit}/comments/${postId}/test-post/`,
        subreddit_id: `t5_${subreddit}`,
        url,
        url_overridden_by_dest: url,
        thumbnail: "",
        is_self: true,
        is_video: false,
      },
      post_comments: [],
    },
  };
}

function buildRedditResult(url: string): FetchRedditPostByUrlResult {
  const body = buildDefaultRedditBody(url);
  const headers = new Headers(DEFAULT_REDDIT_RATE_LIMIT_HEADERS);
  return {
    body,
    entity: mapReddit3PostToEntity(body),
    rateLimit: parseReddit3RateLimitInfo(headers),
  };
}

function buildRedditFetchResponse(permalink: string): RedditFetchResponse {
  const url = `https://www.reddit.com${permalink}`;
  const entity = buildRedditResult(url).entity;
  const now = Date.now();
  return {
    data: {
      children: [
        {
          data: {
            ...entity,
            created_at: now,
            updated_at: now,
          },
        },
      ],
    },
  };
}

function buildDefaultSubredditAboutBody(
  subredditName: string,
): Reddit60SubredditAboutResponse {
  const normalizedName = subredditName.replace(/^r\//i, "").trim() || "test";
  return {
    status: "success",
    body: {
      data: {
        display_name: normalizedName,
        display_name_prefixed: `r/${normalizedName}`,
        name: `t5_${normalizedName.toLowerCase()}`,
        title: normalizedName,
        public_description: `Test subreddit description for ${normalizedName}`,
        subscribers: 42,
        active_user_count: 3,
        community_icon: ONE_PIXEL_GIF_DATA_URL,
        banner_background_image: ONE_PIXEL_GIF_DATA_URL,
      },
    },
  };
}

function buildSubredditResult(name: string): FetchSubredditByNameResult {
  const body = buildDefaultSubredditAboutBody(name);
  return {
    body,
    entity: mapSubredditAboutToEntity(body, {
      subredditName: name,
    }),
  };
}

export class TestRedditService implements RedditServiceInterface {
  private postsByUrl = new Map<string, FetchRedditPostByUrlResult>();
  private postsByPermalink = new Map<string, RedditFetchResponse>();
  private subredditsByName = new Map<string, FetchSubredditByNameResult>();
  private shareUrlRedirects = new Map<string, string>();

  constructor(private options: TestRedditServiceOptions = {}) {
    for (const [url, result] of Object.entries(options.postsByUrl ?? {})) {
      this.postsByUrl.set(url, result);
    }
    for (const [permalink, result] of Object.entries(
      options.postsByPermalink ?? {},
    )) {
      this.postsByPermalink.set(permalink, result);
    }
    for (const [name, result] of Object.entries(
      options.subredditsByName ?? {},
    )) {
      this.subredditsByName.set(name.toLowerCase(), result);
    }
    for (const [sourceUrl, resolvedUrl] of Object.entries(
      options.shareUrlRedirects ?? {},
    )) {
      this.shareUrlRedirects.set(sourceUrl, resolvedUrl);
    }

    const redditFixture = loadRedditFixture();
    const fixtureHeaders = new Headers(redditFixture.rateLimitHeaders);
    this.postsByUrl.set(redditFixture.postUrl, {
      body: redditFixture.rawBody,
      entity: mapReddit3PostToEntity(redditFixture.rawBody),
      rateLimit: parseReddit3RateLimitInfo(fixtureHeaders),
    });
  }

  setPostByUrl(params: { url: string; result: FetchRedditPostByUrlResult }) {
    this.postsByUrl.set(params.url, params.result);
  }

  setPostByPermalink(params: {
    permalink: string;
    result: RedditFetchResponse;
  }) {
    this.postsByPermalink.set(params.permalink, params.result);
  }

  setSubredditByName(params: {
    name: string;
    result: FetchSubredditByNameResult;
  }) {
    this.subredditsByName.set(params.name.toLowerCase(), params.result);
  }

  setShareUrlRedirect(params: { sourceUrl: string; resolvedUrl: string }) {
    this.shareUrlRedirects.set(params.sourceUrl, params.resolvedUrl);
  }

  async fetchRedditPost(permalink: string): Promise<RedditFetchResponse> {
    if (this.options.fetchRedditPost) {
      return this.options.fetchRedditPost(permalink);
    }

    return (
      this.postsByPermalink.get(permalink) ??
      buildRedditFetchResponse(permalink)
    );
  }

  async fetchPostByUrl(url: string): Promise<FetchRedditPostByUrlResult> {
    if (this.options.fetchPostByUrl) {
      return this.options.fetchPostByUrl(url);
    }

    return this.postsByUrl.get(url) ?? buildRedditResult(url);
  }

  async fetchRemoteAsset(
    _sourceUrl: string,
  ): Promise<Awaited<ReturnType<RedditServiceInterface["fetchRemoteAsset"]>>> {
    return {
      bytes: ONE_PIXEL_PNG_BYTES,
      contentType: "image/png",
    };
  }

  async resolveVideoAudioFileUrl(
    videoUrl: string | undefined,
  ): Promise<string | undefined> {
    return videoUrl;
  }

  async resolveShareUrl(url: string): Promise<string> {
    if (this.options.resolveShareUrl) {
      return this.options.resolveShareUrl(url);
    }

    return this.shareUrlRedirects.get(url) ?? url;
  }

  async fetchSubredditByName(
    name: string,
  ): Promise<FetchSubredditByNameResult> {
    if (this.options.fetchSubredditByName) {
      return this.options.fetchSubredditByName(name);
    }

    const normalizedName = name.replace(/^r\//i, "").toLowerCase();
    return (
      this.subredditsByName.get(normalizedName) ??
      buildSubredditResult(normalizedName)
    );
  }
}
