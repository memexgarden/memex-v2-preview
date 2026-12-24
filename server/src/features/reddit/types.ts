import type { Effect } from "effect";
import type {
  RedditContentEntity,
  SubredditContentEntity,
} from "@app/common/features/page-interactions/types";

export interface RedditFetchResponse {
  data: {
    children: {
      data: RedditContentEntity;
    }[];
  };
}

export type Reddit3RateLimitInfo = {
  requestsLimit?: number;
  requestsRemaining?: number;
  requestsReset?: number;
};

type Reddit3VideoMedia = {
  reddit_video?: {
    fallback_url?: string;
    hls_url?: string;
    dash_url?: string;
    duration?: number;
  } | null;
} | null;

type Reddit3PreviewMedia = {
  images?: Array<{
    source?: {
      url?: string;
    };
  }>;
};

type Reddit3MediaMetadata = Record<
  string,
  {
    s?: {
      u?: string;
    };
  }
>;

type Reddit3CommentResponse = {
  id: string;
  name?: string;
  author?: string;
  author_name?: string;
  content?: string;
  body?: string;
  text?: string;
  up_votes?: number;
  score?: number;
  created_utc?: number;
  created?: number;
  replies?: Reddit3CommentResponse[];
};

export interface Reddit3PostResponse {
  meta?: {
    version?: string;
    status?: number;
    copywrite?: string;
    totalComments?: number;
    total_comments?: number;
  };
  body: {
    post: {
      id?: string;
      name?: string;
      subreddit?: string;
      title?: string;
      selftext?: string;
      body?: string;
      text?: string;
      author?: string;
      author_name?: string;
      permalink?: string;
      subreddit_id?: string;
      url?: string;
      url_overridden_by_dest?: string;
      thumbnail?: string;
      is_self?: boolean;
      is_video?: boolean;
      created_utc?: number;
      preview?: Reddit3PreviewMedia;
      media_metadata?: Reddit3MediaMetadata;
      media?: Reddit3VideoMedia;
      secure_media?: Reddit3VideoMedia;
    };
    post_comments: Reddit3CommentResponse[];
  };
}

export interface FetchRedditPostByUrlResult {
  body: Reddit3PostResponse | RedditFetchResponse;
  entity: UnsavedRedditContentEntity;
  rateLimit: Reddit3RateLimitInfo;
}

export type RedditSubredditInfoResponse = {
  status?: string;
  meta?: Record<string, unknown>;
  body?:
    | {
        data?: Record<string, unknown>;
      }
    | Record<string, unknown>;
  data?: Record<string, unknown>;
  subreddit?: Record<string, unknown>;
};

export type Reddit60SubredditAboutResponse = RedditSubredditInfoResponse;

export interface FetchSubredditByNameResult {
  body: RedditSubredditInfoResponse;
  entity: UnsavedSubredditContentEntity;
}

export type RedditRemoteAsset = {
  bytes: Uint8Array;
  contentType: string;
};

export interface RedditServiceInterface {
  fetchRedditPost(permalink: string): Promise<RedditFetchResponse>;
  fetchPostByUrl(url: string): Promise<FetchRedditPostByUrlResult>;
  fetchSubredditByName(name: string): Promise<FetchSubredditByNameResult>;
  fetchRemoteAsset(sourceUrl: string): Promise<RedditRemoteAsset>;
  resolveVideoAudioFileUrl(
    videoUrl: string | undefined,
  ): Promise<string | undefined>;
  resolveShareUrl(url: string): Promise<string>;
}

/** Requests that go to Reddit without the social content provider. */
export interface DirectRedditServiceInterface extends Pick<
  RedditServiceInterface,
  "resolveShareUrl"
> {
  fetchRemoteAssetEffect(
    sourceUrl: string,
  ): Effect.Effect<RedditRemoteAsset, unknown>;
  resolveVideoAudioFileUrlEffect(
    videoUrl: string | undefined,
  ): Effect.Effect<string | undefined>;
}

export type UnsavedRedditContentEntity = Omit<
  RedditContentEntity,
  "created_at" | "updated_at"
>;

export type UnsavedSubredditContentEntity = Omit<
  SubredditContentEntity,
  "created_at" | "updated_at"
>;

export type { RedditContentEnrichmentCollaborators } from "./utils/content-enrichment";

export type { RedditMediaWorkflow } from "./logic/reddit-media-logic";
