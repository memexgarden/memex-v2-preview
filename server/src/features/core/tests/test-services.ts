import type {
  RedditFetchResponse,
  FetchRedditPostByUrlResult,
  FetchSubredditByNameResult,
  Reddit3PostResponse,
  Reddit60SubredditAboutResponse,
} from "../../reddit/types";
import {
  mapSubredditAboutToEntity,
  mapReddit3PostToEntity,
  parseReddit3RateLimitInfo,
} from "../../reddit/services/reddit-service";
import type { BackendServicesModules } from "../services/types";
import { CryptoService } from "@app/common/services/crypto";
import { createRuntimeConfig } from "@app/common/services/runtime-config";
import { createBackendServices } from "../live/backend-services";
import { ProviderRuntimeService } from "@app/common/features/ai-runtime/services/provider-runtime-service";
import type { BackendDatabaseClient } from "../database/database";
import type { OpenRouterServiceInterface } from "../../open-router/types";
import { YoutubeService } from "../../youtube/services/youtube-service";
import type { SocialServiceInterface } from "../../social/types";
import { ImagesService } from "../../images/services/images-service";
import { LinkedInService } from "../../linkedIn/services/linkedin-service";
import { extractLinkedInPostSaveDataFromHtml } from "../../linkedIn/handlers/get-linkedin-post-data";
import type { FacebookServiceInterface } from "../../facebook/services/facebook-service";
import type { InstagramServiceInterface } from "../../instagram/types";
import type { TiktokServiceInterface } from "../../tiktok/types";
import type { RedditServiceInterface } from "../../reddit/types";
import type {
  MediaTranscriptionServiceInterface,
  MediaTranscriptionTestModeOptions,
} from "../../media-transcription/services/media-transcription-service";
import type { MediaTranscriptionResponse } from "../../media-transcription/types";
import type { XaiSpeechToTextServiceInterface } from "../../xai/services/xai-speech-to-text-service";
import {
  TestStripeService,
  type TestStripeServiceOptions,
} from "../../entitlements/services/test-stripe-service";
export { TestStripeService, type TestStripeServiceOptions };
import type {
  RevenueCatCustomerState,
  RevenueCatServiceInterface,
} from "../../entitlements/utils/revenuecat";
import type { ScraperServiceInterface } from "../../scrapers/types";
import type {
  BookMetadataPatch,
  BooksServiceInterface,
} from "../../books/services/google-books-service";
import type { BookContentEntity } from "@app/common/features/page-interactions/types";
import type {
  AirtableServiceInterface,
  AirtableUser,
} from "../../airtable/types";
import type {
  FeaturebaseContact,
  FeaturebaseServiceInterface,
} from "../../featurebase/services/featurebase-service";
import type { AssemblyAIServiceInterface } from "../../assembly-ai/types";
import {
  TestSharingInviteService,
  type TestSharingInviteServiceOptions,
} from "../../sharing/services/test-sharing-invite-service";
import { TestPdfIngestionRunnerService } from "../../pdf-ingestion/services/test-pdf-ingestion-runner-service";
import { TestAutoTaggingBackfillRunnerService } from "../../auto-tagging/services/test-auto-tagging-backfill-runner-service";
import { TestMediaTranscriptionRunnerService } from "../../page-interactions/services/test-media-transcription-runner-service";
import { TestSaveContentBulkImportRunnerService } from "../../page-interactions/services/test-save-content-bulk-import-runner-service";
import { extractTwitterVideoMediaEntries } from "@app/common/features/twitter/utils/media";
import { loadTweetVideoTranscriptFixture } from "../../twitter/testing/fixtures";
import { parseTweetPayload } from "../../twitter/utils/parse-tweet-payload";
import { loadTiktokFixture } from "../../tiktok/testing/fixtures";
import { loadRedditFixture } from "../../reddit/testing/fixtures";
import {
  loadFacebookPostFixture,
  loadFacebookReelFixture,
  loadFacebookTomBilyeuPostFixture,
} from "@app/common/features/testing/facebook-fixtures";
import {
  TestOpenRouterService,
  type TestOpenRouterServiceOptions,
} from "./test-open-router-service";
import {
  ONE_PIXEL_GIF_DATA_URL,
  ONE_PIXEL_PNG_BYTES,
} from "./test-service-images";
import {
  TestYoutubeChannelService,
  TestYoutubeTranscriptService,
  type TestYoutubeChannelServiceOptions,
  type TestYoutubeTranscriptServiceOptions,
} from "./test-youtube-services";
import {
  TestTwitterBotService,
  TestTwitterService,
  type TestTwitterBotServiceOptions,
  type TestTwitterServiceOptions,
} from "./test-twitter-services";

const DEFAULT_TIKTOK_SUBTITLE_DATA_URL = `data:text/vtt;base64,${Buffer.from(
  "WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nTest TikTok subtitle\n",
).toString("base64")}`;
const DEFAULT_REDDIT_RATE_LIMIT_HEADERS = {
  "x-ratelimit-requests-limit": "100",
  "x-ratelimit-requests-remaining": "42",
  "x-ratelimit-requests-reset": "450145",
};

export type TestTiktokServiceOptions = {
  postsById?: Record<string, unknown>;
  fetchPostDetail?: (videoId: string) => Promise<unknown>;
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

export type TestFacebookServiceOptions = {
  postsByUrl?: Record<string, unknown>;
  fetchPost?: (url: string) => Promise<unknown>;
  remoteAssetsByUrl?: Record<
    string,
    { bytes: Uint8Array; contentType: string }
  >;
  fetchRemoteAsset?: (
    sourceUrl: string,
  ) => Promise<{ bytes: Uint8Array; contentType: string }>;
};

export type TestInstagramServiceOptions = {
  payloadsByUrl?: Record<string, unknown>;
  profilePayloadsByUsername?: Record<string, unknown>;
  fetchContent?: (url: string) => Promise<unknown>;
  fetchProfile?: (username: string) => Promise<unknown>;
  remoteAssetsByUrl?: Record<
    string,
    { bytes: Uint8Array; contentType: string }
  >;
  fetchRemoteAsset?: (
    sourceUrl: string,
  ) => Promise<{ bytes: Uint8Array; contentType: string }>;
};

export type TestBackendServiceOverrides = {
  openRouter?: TestOpenRouterServiceOptions;
  youtubeTranscripts?: TestYoutubeTranscriptServiceOptions;
  youtubeChannels?: TestYoutubeChannelServiceOptions;
  twitter?: TestTwitterServiceOptions;
  facebook?: TestFacebookServiceOptions;
  instagram?: TestInstagramServiceOptions;
  tiktok?: TestTiktokServiceOptions;
  reddit?: TestRedditServiceOptions;
  scrapers?: TestScraperServiceOptions;
  airtable?: TestAirtableServiceOptions;
  featurebase?: TestFeaturebaseServiceOptions;
  assemblyAI?: TestAssemblyAIServiceOptions;
  mediaTranscription?: TestMediaTranscriptionServiceOptions;
  xaiSpeechToText?: TestXaiSpeechToTextServiceOptions;
  twitterBot?: TestTwitterBotServiceOptions;
  stripe?: TestStripeServiceOptions;
  revenueCat?: TestRevenueCatServiceOptions;
  sharingInvites?: TestSharingInviteServiceOptions;
  pdfIngestionRunner?: TestPdfIngestionRunnerService;
  autoTaggingBackfillRunner?: TestAutoTaggingBackfillRunnerService;
  saveContentBulkImportRunner?: TestSaveContentBulkImportRunnerService;
  mediaTranscriptionRunner?: TestMediaTranscriptionRunnerService;
  books?: TestBooksServiceOptions;
};

export type TestBooksServiceOptions = {
  enrichBook?: (
    entity: Partial<BookContentEntity>,
  ) => Promise<BookMetadataPatch> | BookMetadataPatch;
};

export class TestBooksService implements BooksServiceInterface {
  constructor(private readonly options: TestBooksServiceOptions = {}) {}

  async fetchBookCover(
    _sourceUrl: string,
  ): Promise<Awaited<ReturnType<BooksServiceInterface["fetchBookCover"]>>> {
    return {
      bytes: ONE_PIXEL_PNG_BYTES,
      contentType: "image/png",
    };
  }

  async searchOpenLibrary(
    _params: Parameters<BooksServiceInterface["searchOpenLibrary"]>[0],
  ): Promise<Awaited<ReturnType<BooksServiceInterface["searchOpenLibrary"]>>> {
    return [];
  }

  async searchOpenLibraryAuthors(
    _params: Parameters<BooksServiceInterface["searchOpenLibraryAuthors"]>[0],
  ): Promise<
    Awaited<ReturnType<BooksServiceInterface["searchOpenLibraryAuthors"]>>
  > {
    return [];
  }

  async enrichBook(
    entity: Partial<BookContentEntity>,
  ): Promise<BookMetadataPatch> {
    return this.options.enrichBook?.(entity) ?? {};
  }
}

export type TestMediaTranscriptionServiceOptions = {
  transcriptionsByUrl?: Record<string, MediaTranscriptionResponse>;
  transcriptionErrorsByUrl?: Record<string, string>;
  strictUnexpectedCalls?: boolean;
  transcribeMediaUrl?: (
    url: string,
    options?: Parameters<
      MediaTranscriptionServiceInterface["transcribeMediaUrl"]
    >[1],
  ) => Promise<MediaTranscriptionResponse>;
  transcribeMediaBytes?: (
    media: Parameters<
      MediaTranscriptionServiceInterface["transcribeMediaBytes"]
    >[0],
    options?: Parameters<
      MediaTranscriptionServiceInterface["transcribeMediaBytes"]
    >[1],
  ) => Promise<MediaTranscriptionResponse>;
};

export type TestXaiSpeechToTextServiceOptions = {
  transcriptionsByUrl?: Record<string, MediaTranscriptionResponse>;
  transcriptionErrorsByUrl?: Record<string, string>;
  strictUnexpectedCalls?: boolean;
  transcribeMediaUrl?: (
    url: string,
    options?: {
      testMode?: MediaTranscriptionTestModeOptions;
      speakerId?: boolean;
      language?: string;
      chunkDurationSeconds?: number;
      chunkConcurrency?: number;
      sampleSeconds?: number;
      minSpeakerSeconds?: number;
      minSpeakerRatio?: number;
      reconciliationThreshold?: number;
    },
  ) => Promise<MediaTranscriptionResponse>;
};

export type TestRevenueCatServiceOptions = {
  customerStateByUserId?: Record<string, RevenueCatCustomerState>;
  getCustomerState?: (appUserId: string) => Promise<RevenueCatCustomerState>;
};

export type TestScraperServiceOptions = {
  jsonByUrl?: Record<string, unknown>;
  fetchJSON?: <T>(urlToScrape: string) => Promise<T>;
};

export type TestAirtableServiceOptions = {
  usersByEmail?: Record<string, AirtableUser>;
  createOrUpdateUser?: (user: AirtableUser) => Promise<void>;
};

export type TestFeaturebaseServiceOptions = {
  upsertContact?: (contact: FeaturebaseContact) => Promise<void>;
};

export type TestAssemblyAIServiceOptions = {
  transcriptsByAudioUrl?: Record<
    string,
    {
      transcript: Array<{
        offset: string;
        text: string;
        duration: number;
      }>;
      transcriptText: string;
    }
  >;
  transcribeAudioFile?: (audioUrl: string) => Promise<{
    transcript: Array<{
      offset: string;
      text: string;
      duration: number;
    }>;
    transcriptText: string;
  }>;
  transcribeAudioBuffer?: (audioBuffer: Buffer) => Promise<{
    transcript: Array<{
      offset: string;
      text: string;
      duration: number;
    }>;
    transcriptText: string;
  }>;
  getTranscriptStatus?: (transcriptId: string) => Promise<unknown>;
};

export function createFallbackTestOpenRouterService(
  options: TestOpenRouterServiceOptions = {},
): OpenRouterServiceInterface {
  return new TestOpenRouterService(options);
}

export class TestSocialService implements SocialServiceInterface {
  async fetchRemoteImageAsset() {
    return {
      bytes: ONE_PIXEL_PNG_BYTES,
      contentType: "image/png",
    };
  }
}

export class TestLinkedInService extends LinkedInService {
  async fetchPublicPost(url: string) {
    return extractLinkedInPostSaveDataFromHtml({
      url,
      html: await this.fetchPublicPostHtml(url),
    });
  }
}

export class TestFacebookService implements FacebookServiceInterface {
  private postsByUrl = new Map<string, unknown>();
  private remoteAssetsByUrl = new Map<
    string,
    { bytes: Uint8Array; contentType: string }
  >();

  constructor(private options: TestFacebookServiceOptions = {}) {
    const facebookFixtures = [
      loadFacebookPostFixture(),
      loadFacebookReelFixture(),
      loadFacebookTomBilyeuPostFixture(),
    ];
    for (const fixture of facebookFixtures) {
      this.postsByUrl.set(fixture.url, fixture.payload);
    }
    for (const [url, payload] of Object.entries(options.postsByUrl ?? {})) {
      this.postsByUrl.set(url, payload);
    }
    for (const [sourceUrl, asset] of Object.entries(
      options.remoteAssetsByUrl ?? {},
    )) {
      this.remoteAssetsByUrl.set(sourceUrl, asset);
    }
  }

  async fetchPost(url: string): Promise<unknown> {
    if (this.options.fetchPost) {
      return this.options.fetchPost(url);
    }

    return this.postsByUrl.get(url) ?? { url };
  }

  async fetchRemoteAsset(
    sourceUrl: string,
  ): Promise<{ bytes: Uint8Array; contentType: string }> {
    if (this.options.fetchRemoteAsset) {
      return this.options.fetchRemoteAsset(sourceUrl);
    }

    const configuredAsset = this.remoteAssetsByUrl.get(sourceUrl);
    if (configuredAsset) {
      return configuredAsset;
    }

    return {
      bytes: ONE_PIXEL_PNG_BYTES,
      contentType: "image/png",
    };
  }
}

function buildDefaultInstagramPayload(url: string): unknown {
  const parsed = new URL(url);
  const parts = parsed.pathname.split("/").filter(Boolean);
  const handle = parts.length === 1 ? parts[0] : "test-instagram-author";

  if (parts.length === 1) {
    return {
      media: [
        {
          url: ONE_PIXEL_GIF_DATA_URL,
          thumb: ONE_PIXEL_GIF_DATA_URL,
          is_video: false,
          caption: "",
        },
      ],
      owner: {
        username: handle,
        id: 123456,
        profile_picture: ONE_PIXEL_GIF_DATA_URL,
        follower_count: 10,
        following_count: 20,
        biography: "Test Instagram bio",
        full_name: "Test Instagram Profile",
        is_private: false,
        is_verified: false,
        bio_links: ["https://example.com"],
      },
    };
  }

  return {
    media: [
      {
        url: ONE_PIXEL_GIF_DATA_URL,
        thumb: ONE_PIXEL_GIF_DATA_URL,
        is_video: false,
        caption: "Test Instagram caption",
      },
    ],
    owner: {
      username: "test-instagram-author",
      id: 123456,
      profile_picture: ONE_PIXEL_GIF_DATA_URL,
      full_name: "Test Instagram Author",
    },
  };
}

export class TestInstagramService implements InstagramServiceInterface {
  private payloadsByUrl = new Map<string, unknown>();
  private profilePayloadsByUsername = new Map<string, unknown>();
  private remoteAssetsByUrl = new Map<
    string,
    { bytes: Uint8Array; contentType: string }
  >();

  constructor(private options: TestInstagramServiceOptions = {}) {
    for (const [url, payload] of Object.entries(options.payloadsByUrl ?? {})) {
      this.payloadsByUrl.set(url, payload);
    }
    for (const [username, payload] of Object.entries(
      options.profilePayloadsByUsername ?? {},
    )) {
      this.profilePayloadsByUsername.set(
        username.trim().replace(/^@+/, "").toLowerCase(),
        payload,
      );
    }
    for (const [sourceUrl, asset] of Object.entries(
      options.remoteAssetsByUrl ?? {},
    )) {
      this.remoteAssetsByUrl.set(sourceUrl, asset);
    }
  }

  async fetchContent(url: string): Promise<unknown> {
    if (this.options.fetchContent) {
      return this.options.fetchContent(url);
    }

    return this.payloadsByUrl.get(url) ?? buildDefaultInstagramPayload(url);
  }

  async fetchProfile(username: string): Promise<unknown> {
    if (this.options.fetchProfile) {
      return this.options.fetchProfile(username);
    }

    const normalizedUsername = username.trim().replace(/^@+/, "").toLowerCase();
    return (
      this.profilePayloadsByUsername.get(normalizedUsername) ?? {
        result: {
          id: "123456",
          username: normalizedUsername || "test-instagram-author",
          full_name: "Test Instagram Author",
          biography: "Test Instagram profile biography",
          is_private: false,
          profile_pic_url_hd: ONE_PIXEL_GIF_DATA_URL,
          edge_followed_by: {
            count: 1000,
          },
          edge_follow: {
            count: 100,
          },
        },
      }
    );
  }

  async fetchRemoteAsset(
    sourceUrl: string,
  ): Promise<{ bytes: Uint8Array; contentType: string }> {
    if (this.options.fetchRemoteAsset) {
      return this.options.fetchRemoteAsset(sourceUrl);
    }

    const configuredAsset = this.remoteAssetsByUrl.get(sourceUrl);
    if (configuredAsset) {
      return configuredAsset;
    }

    return {
      bytes: ONE_PIXEL_PNG_BYTES,
      contentType: "image/png",
    };
  }
}

function buildDefaultTiktokPayload(videoId: string): unknown {
  return {
    itemInfo: {
      itemStruct: {
        id: videoId,
        desc: `Test TikTok description for ${videoId}`,
        originalUrl: `https://www.tiktok.com/@test/video/${videoId}`,
        music: {
          id: `music-${videoId}`,
          title: `Test sound for ${videoId}`,
          playUrl: `https://media.test/tiktok-audio/${videoId}.mp3`,
        },
        author: {
          id: `author-${videoId}`,
          uniqueId: "test-author",
          nickname: "Test TikTok Author",
          signature: "Test TikTok signature",
          avatarMedium: ONE_PIXEL_GIF_DATA_URL,
        },
        video: {
          originCover: ONE_PIXEL_GIF_DATA_URL,
          subtitleInfos: [
            {
              LanguageCodeName: "eng-US",
              Url: DEFAULT_TIKTOK_SUBTITLE_DATA_URL,
              url: DEFAULT_TIKTOK_SUBTITLE_DATA_URL,
            },
          ],
        },
      },
    },
  };
}

export class TestTiktokService implements TiktokServiceInterface {
  private postsById = new Map<string, unknown>();

  constructor(private options: TestTiktokServiceOptions = {}) {
    for (const [videoId, payload] of Object.entries(options.postsById ?? {})) {
      this.postsById.set(videoId, payload);
    }

    const tiktokFixture = loadTiktokFixture();
    this.postsById.set(tiktokFixture.videoId, tiktokFixture.mockedPayload);
  }

  setPostDetail(params: { videoId: string; payload: unknown }) {
    this.postsById.set(params.videoId, params.payload);
  }

  async fetchPostDetail(videoId: string): Promise<unknown> {
    if (this.options.fetchPostDetail) {
      return this.options.fetchPostDetail(videoId);
    }

    return this.postsById.get(videoId) ?? buildDefaultTiktokPayload(videoId);
  }

  async fetchRemoteAsset(
    _sourceUrl: string,
  ): Promise<Awaited<ReturnType<TiktokServiceInterface["fetchRemoteAsset"]>>> {
    return {
      bytes: ONE_PIXEL_PNG_BYTES,
      contentType: "image/png",
    };
  }

  async fetchSubtitle(_subtitleUrl: string): Promise<string> {
    return "WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nTest TikTok subtitle\n";
  }
}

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

function buildDefaultMediaTranscription(
  url: string,
): MediaTranscriptionResponse {
  return {
    text: `Test transcription for ${url}`,
    segments: [
      {
        start: 0,
        end: 2,
        text: `Test transcription for ${url}`,
      },
    ],
    transcription_info: {
      language: "en",
    },
  };
}

export class TestMediaTranscriptionService implements MediaTranscriptionServiceInterface {
  private transcriptionsByUrl = new Map<string, MediaTranscriptionResponse>();
  private transcriptionErrorsByUrl = new Map<string, string>();

  constructor(private options: TestMediaTranscriptionServiceOptions = {}) {
    for (const [url, transcription] of Object.entries(
      options.transcriptionsByUrl ?? {},
    )) {
      this.transcriptionsByUrl.set(url, transcription);
    }
    for (const [url, errorMessage] of Object.entries(
      options.transcriptionErrorsByUrl ?? {},
    )) {
      this.transcriptionErrorsByUrl.set(url, errorMessage);
    }

    const tweetFixture = loadTweetVideoTranscriptFixture();
    const parsedTweet = parseTweetPayload(
      tweetFixture.tweetPayload,
      tweetFixture.tweetId,
    );
    const fixtureCandidateUrls = new Set<string>([
      tweetFixture.transcriptionVideoUrl,
    ]);
    for (const video of extractTwitterVideoMediaEntries(parsedTweet)) {
      if (video.original_url?.trim()) {
        fixtureCandidateUrls.add(video.original_url.trim());
      }
      if (video.audio_url?.trim()) {
        fixtureCandidateUrls.add(video.audio_url.trim());
      }
    }
    for (const url of fixtureCandidateUrls) {
      this.transcriptionsByUrl.set(url, tweetFixture.transcriptionResponse);
    }
  }

  setTranscription(params: {
    url: string;
    transcription: MediaTranscriptionResponse;
  }) {
    this.transcriptionErrorsByUrl.delete(params.url);
    this.transcriptionsByUrl.set(params.url, params.transcription);
  }

  setTranscriptionError(params: { url: string; errorMessage: string }) {
    this.transcriptionsByUrl.delete(params.url);
    this.transcriptionErrorsByUrl.set(params.url, params.errorMessage);
  }

  async transcribeMediaUrl(
    url: string,
    options?: Parameters<
      MediaTranscriptionServiceInterface["transcribeMediaUrl"]
    >[1],
  ): Promise<MediaTranscriptionResponse> {
    if (this.options.transcribeMediaUrl) {
      return this.options.transcribeMediaUrl(url, options);
    }

    if (options?.testMode?.enabled === true) {
      return options.testMode.mockTranscript;
    }

    if (this.transcriptionsByUrl.has(url)) {
      return this.transcriptionsByUrl.get(url) as MediaTranscriptionResponse;
    }

    if (this.transcriptionErrorsByUrl.has(url)) {
      throw new Error(this.transcriptionErrorsByUrl.get(url) as string);
    }

    if (this.options.strictUnexpectedCalls) {
      throw new Error(
        `Unexpected TestMediaTranscriptionService.transcribeMediaUrl call for url "${url}"`,
      );
    }

    return buildDefaultMediaTranscription(url);
  }

  async transcribeMediaBytes(
    media: {
      bytes: Uint8Array;
      mimeType: string;
      fileName?: string;
    },
    options?: Parameters<
      MediaTranscriptionServiceInterface["transcribeMediaBytes"]
    >[1],
  ): Promise<MediaTranscriptionResponse> {
    if (this.options.transcribeMediaBytes) {
      return this.options.transcribeMediaBytes(media, options);
    }

    if (options?.testMode?.enabled === true) {
      return options.testMode.mockTranscript;
    }

    return buildDefaultMediaTranscription(
      media.fileName ?? `bytes:${media.mimeType}:${media.bytes.byteLength}`,
    );
  }
}

export class TestXaiSpeechToTextService implements XaiSpeechToTextServiceInterface {
  private transcriptionsByUrl = new Map<string, MediaTranscriptionResponse>();
  private transcriptionErrorsByUrl = new Map<string, string>();

  constructor(private options: TestXaiSpeechToTextServiceOptions = {}) {
    for (const [url, transcription] of Object.entries(
      options.transcriptionsByUrl ?? {},
    )) {
      this.transcriptionsByUrl.set(url, transcription);
    }
    for (const [url, errorMessage] of Object.entries(
      options.transcriptionErrorsByUrl ?? {},
    )) {
      this.transcriptionErrorsByUrl.set(url, errorMessage);
    }
  }

  setTranscription(params: {
    url: string;
    transcription: MediaTranscriptionResponse;
  }) {
    this.transcriptionErrorsByUrl.delete(params.url);
    this.transcriptionsByUrl.set(params.url, params.transcription);
  }

  setTranscriptionError(params: { url: string; errorMessage: string }) {
    this.transcriptionsByUrl.delete(params.url);
    this.transcriptionErrorsByUrl.set(params.url, params.errorMessage);
  }

  async transcribeMediaUrl(
    url: string,
    options?: {
      language?: string;
    },
  ): Promise<MediaTranscriptionResponse> {
    if (this.options.transcribeMediaUrl) {
      return this.options.transcribeMediaUrl(url, options);
    }

    if (this.transcriptionsByUrl.has(url)) {
      return this.transcriptionsByUrl.get(url) as MediaTranscriptionResponse;
    }

    if (this.transcriptionErrorsByUrl.has(url)) {
      throw new Error(this.transcriptionErrorsByUrl.get(url) as string);
    }

    if (this.options.strictUnexpectedCalls) {
      throw new Error(
        `Unexpected TestXaiSpeechToTextService.transcribeMediaUrl call for url "${url}"`,
      );
    }

    return {
      text: "",
      segments: [],
      transcription_info: { language: options?.language ?? "en" },
    };
  }
}

function buildDefaultRevenueCatCustomerState(
  userId: string,
): RevenueCatCustomerState {
  return {
    originalAppUserId: userId,
    hasActiveAppStoreEntitlement: false,
    hasActiveMobileEntitlement: false,
    activeMobileProductIds: [],
  };
}

function buildDefaultAssemblyAITranscription(source: string) {
  return {
    transcript: [
      {
        offset: "00:00",
        text: `Test transcription for ${source}`,
        duration: 2,
      },
    ],
    transcriptText: `Test transcription for ${source}`,
  };
}

export class TestScraperService implements ScraperServiceInterface {
  private jsonByUrl = new Map<string, unknown>();

  constructor(private options: TestScraperServiceOptions = {}) {
    for (const [url, value] of Object.entries(options.jsonByUrl ?? {})) {
      this.jsonByUrl.set(url, value);
    }
  }

  setJSON(params: { url: string; payload: unknown }) {
    this.jsonByUrl.set(params.url, params.payload);
  }

  async fetchJSON<T>(urlToScrape: string): Promise<T> {
    if (this.options.fetchJSON) {
      return this.options.fetchJSON<T>(urlToScrape);
    }

    if (!this.jsonByUrl.has(urlToScrape)) {
      throw new Error(`No test scraper payload configured for ${urlToScrape}`);
    }

    return this.jsonByUrl.get(urlToScrape) as T;
  }
}

export class TestAirtableService implements AirtableServiceInterface {
  private usersByEmail = new Map<string, AirtableUser>();

  constructor(private options: TestAirtableServiceOptions = {}) {
    for (const [email, user] of Object.entries(options.usersByEmail ?? {})) {
      this.usersByEmail.set(email, user);
    }
  }

  setUser(user: AirtableUser) {
    this.usersByEmail.set(user.email, user);
  }

  getUser(email: string): AirtableUser | undefined {
    return this.usersByEmail.get(email);
  }

  async createOrUpdateUser(user: AirtableUser): Promise<void> {
    if (this.options.createOrUpdateUser) {
      return this.options.createOrUpdateUser(user);
    }

    this.usersByEmail.set(user.email, user);
  }
}

export class TestFeaturebaseService implements FeaturebaseServiceInterface {
  readonly contacts: FeaturebaseContact[] = [];

  constructor(private options: TestFeaturebaseServiceOptions = {}) {}

  async upsertContact(contact: FeaturebaseContact): Promise<void> {
    if (this.options.upsertContact) {
      return this.options.upsertContact(contact);
    }
    this.contacts.push(contact);
  }
}

export class TestAssemblyAIService implements AssemblyAIServiceInterface {
  private transcriptsByAudioUrl = new Map<
    string,
    ReturnType<typeof buildDefaultAssemblyAITranscription>
  >();

  constructor(private options: TestAssemblyAIServiceOptions = {}) {
    for (const [audioUrl, transcription] of Object.entries(
      options.transcriptsByAudioUrl ?? {},
    )) {
      this.transcriptsByAudioUrl.set(audioUrl, transcription);
    }
  }

  setTranscript(params: {
    audioUrl: string;
    transcription: ReturnType<typeof buildDefaultAssemblyAITranscription>;
  }) {
    this.transcriptsByAudioUrl.set(params.audioUrl, params.transcription);
  }

  async transcribeAudioFile(audioUrl: string) {
    if (this.options.transcribeAudioFile) {
      return this.options.transcribeAudioFile(audioUrl);
    }

    return (
      this.transcriptsByAudioUrl.get(audioUrl) ??
      buildDefaultAssemblyAITranscription(audioUrl)
    );
  }

  async transcribeAudioBuffer(audioBuffer: Buffer) {
    if (this.options.transcribeAudioBuffer) {
      return this.options.transcribeAudioBuffer(audioBuffer);
    }

    return buildDefaultAssemblyAITranscription(
      `buffer:${audioBuffer.toString("base64").slice(0, 16)}`,
    );
  }

  async getTranscriptStatus(transcriptId: string): Promise<unknown> {
    if (this.options.getTranscriptStatus) {
      return this.options.getTranscriptStatus(transcriptId);
    }

    return {
      id: transcriptId,
      status: "completed",
    };
  }
}

export class TestRevenueCatService implements RevenueCatServiceInterface {
  private customerStateByUserId = new Map<string, RevenueCatCustomerState>();

  constructor(private options: TestRevenueCatServiceOptions = {}) {
    for (const [userId, state] of Object.entries(
      options.customerStateByUserId ?? {},
    )) {
      this.customerStateByUserId.set(userId, state);
    }
  }

  setCustomerState(params: {
    userId: string;
    customerState: RevenueCatCustomerState;
  }) {
    this.customerStateByUserId.set(params.userId, params.customerState);
  }

  async getCustomerState(appUserId: string): Promise<RevenueCatCustomerState> {
    if (this.options.getCustomerState) {
      return this.options.getCustomerState(appUserId);
    }

    return (
      this.customerStateByUserId.get(appUserId) ??
      buildDefaultRevenueCatCustomerState(appUserId)
    );
  }
}

export function createHighPriorityTestServices(
  overrides: TestBackendServiceOverrides = {},
) {
  return {
    youtubeTranscripts: new TestYoutubeTranscriptService(
      overrides.youtubeTranscripts,
    ),
    youtubeChannels: new TestYoutubeChannelService(overrides.youtubeChannels),
    twitter: new TestTwitterService(overrides.twitter),
    facebook: new TestFacebookService(overrides.facebook),
    instagram: new TestInstagramService(overrides.instagram),
    tiktok: new TestTiktokService(overrides.tiktok),
    reddit: new TestRedditService(overrides.reddit),
    mediaTranscription: new TestMediaTranscriptionService(
      overrides.mediaTranscription,
    ),
    xaiSpeechToText: new TestXaiSpeechToTextService(overrides.xaiSpeechToText),
    twitterBot: new TestTwitterBotService(overrides.twitterBot),
    stripe: new TestStripeService(overrides.stripe),
    revenueCat: new TestRevenueCatService(overrides.revenueCat),
  };
}

export function createRemainingTestServices(
  overrides: TestBackendServiceOverrides = {},
) {
  return {
    scrapers: new TestScraperService(overrides.scrapers),
    airtable: new TestAirtableService(overrides.airtable),
    featurebase: new TestFeaturebaseService(overrides.featurebase),
    assemblyAI: new TestAssemblyAIService(overrides.assemblyAI),
    sharingInvites: new TestSharingInviteService(overrides.sharingInvites),
    pdfIngestionRunner:
      overrides.pdfIngestionRunner ?? new TestPdfIngestionRunnerService(),
    autoTaggingBackfillRunner:
      overrides.autoTaggingBackfillRunner ??
      new TestAutoTaggingBackfillRunnerService(),
    saveContentBulkImportRunner:
      overrides.saveContentBulkImportRunner ??
      new TestSaveContentBulkImportRunnerService(),
    mediaTranscriptionRunner:
      overrides.mediaTranscriptionRunner ??
      new TestMediaTranscriptionRunnerService(),
    books: new TestBooksService(overrides.books),
  };
}

export function createTestBackendServices(options?: {
  openRouter?: BackendServicesModules["openRouter"];
  overrides?: TestBackendServiceOverrides;
  db?: BackendDatabaseClient;
}): BackendServicesModules {
  const highPriorityServices = createHighPriorityTestServices(
    options?.overrides,
  );
  const remainingServices = createRemainingTestServices(options?.overrides);

  return {
    ...createBackendServices({
      db: options?.db,
      contentEnrichmentFetch: (input, init) => globalThis.fetch(input, init),
    }),
    social: new TestSocialService(),
    linkedIn: new TestLinkedInService((input, init) =>
      globalThis.fetch(input, init),
    ),
    images: new ImagesService((input, init) => globalThis.fetch(input, init)),
    youtube: new YoutubeService((input, init) => globalThis.fetch(input, init)),
    providerRuntime: new (class extends ProviderRuntimeService {
      async listConnectionsForUser() {
        return [];
      }
    })({}),
    runtimeConfig: createRuntimeConfig({
      environment: {
        useEmulator: true,
        mode: "test",
        publicOrigin: "http://localhost:54321",
      },
      localPublicImageFunctionBaseUrl: "http://localhost:54321",
    }),
    crypto: new CryptoService(globalThis.crypto),
    openRouter:
      options?.openRouter ??
      createFallbackTestOpenRouterService(options?.overrides?.openRouter),
    youtubeTranscripts: highPriorityServices.youtubeTranscripts,
    youtubeChannels: highPriorityServices.youtubeChannels,
    twitter: highPriorityServices.twitter,
    facebook: highPriorityServices.facebook,
    instagram: highPriorityServices.instagram,
    tiktok: highPriorityServices.tiktok,
    reddit: highPriorityServices.reddit,
    stripe: highPriorityServices.stripe,
    revenueCat: highPriorityServices.revenueCat,
    scrapers: remainingServices.scrapers,
    airtable: remainingServices.airtable,
    featurebase: remainingServices.featurebase,
    assemblyAI: remainingServices.assemblyAI,
    sharingInvites: remainingServices.sharingInvites,
    pdfIngestionRunner: remainingServices.pdfIngestionRunner,
    autoTaggingBackfillRunner: remainingServices.autoTaggingBackfillRunner,
    saveContentBulkImportRunner: remainingServices.saveContentBulkImportRunner,
    mediaTranscriptionRunner: remainingServices.mediaTranscriptionRunner,
    books: remainingServices.books,
    mediaTranscription: highPriorityServices.mediaTranscription,
    xaiSpeechToText: highPriorityServices.xaiSpeechToText,
    twitterBot: highPriorityServices.twitterBot,
  };
}
