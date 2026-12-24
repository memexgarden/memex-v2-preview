import { Effect } from "effect";
import type { TwitterServiceInterface } from "../../twitter/types";
import { parseTwitterProfilePayload } from "../../twitter/utils/parse-twitter-profile-payload";
import { loadTweetVideoTranscriptFixture } from "../../twitter/testing/fixtures";
import type { TwitterBotServiceInterface } from "../../twitter-bot/services/types";
import {
  ONE_PIXEL_GIF_DATA_URL,
  ONE_PIXEL_PNG_BYTES,
} from "./test-service-images";

const DEFAULT_TWEET_CREATED_AT = "Mon Sep 24 03:35:21 +0000 2012";

export type TestTwitterServiceOptions = {
  tweetsById?: Record<string, unknown>;
  profilesByUsername?: Record<string, unknown>;
  authenticatedUserProfile?: Awaited<
    ReturnType<TwitterServiceInterface["fetchAuthenticatedUserProfile"]>
  >;
  strictUnexpectedCalls?: boolean;
  fetchTweet?: (tweetId: string) => Promise<unknown>;
  fetchBroadcast?: TwitterServiceInterface["fetchBroadcast"];
  fetchUserProfileByUsername?: (username: string) => Promise<unknown>;
  resolveTcoUrl?: TwitterServiceInterface["resolveTcoUrl"];
  fetchPublicXUserProfileByUsername?: TwitterServiceInterface["fetchPublicXUserProfileByUsername"];
  fetchPublicXUserProfileByUserId?: TwitterServiceInterface["fetchPublicXUserProfileByUserId"];
  fetchAuthenticatedUserProfile?: TwitterServiceInterface["fetchAuthenticatedUserProfile"];
};

export type TestTwitterBotServiceOptions = {
  createPost?: (params: {
    text: string;
    inReplyToTweetId?: string;
  }) => Promise<{ id: string }>;
  verifyWebhookSignature?: (
    rawBody: string,
    signatureHeader: string | null,
  ) => boolean;
  getWebhookCrcResponseToken?: (crcToken: string) => string;
};

function buildDefaultTweetPayload(tweetId: string): unknown {
  return {
    result: {
      tweetResult: {
        result: {
          legacy: {
            full_text: `Test tweet content for ${tweetId}`,
            created_at: DEFAULT_TWEET_CREATED_AT,
            entities: {
              media: [],
            },
            extended_entities: {
              media: [],
            },
          },
          core: {
            user_results: {
              result: {
                core: {
                  name: "Test Tweet Author",
                  screen_name: "test_tweet_author",
                },
              },
            },
          },
        },
      },
    },
  };
}

function buildDefaultTwitterProfilePayload(username: string): unknown {
  return {
    result: {
      data: {
        user: {
          result: {
            avatar: {
              image_url: ONE_PIXEL_GIF_DATA_URL,
            },
            core: {
              created_at: DEFAULT_TWEET_CREATED_AT,
              name: `Test ${username}`,
              screen_name: username,
            },
            legacy: {
              description: `Test Twitter profile for ${username}`,
              profile_banner_url: ONE_PIXEL_GIF_DATA_URL,
            },
            rest_id: `profile-${username.toLowerCase()}`,
          },
        },
      },
    },
  };
}

export class TestTwitterService implements TwitterServiceInterface {
  private tweetsById = new Map<string, unknown>();
  private profilesByUsername = new Map<string, unknown>();

  constructor(private options: TestTwitterServiceOptions = {}) {
    for (const [tweetId, payload] of Object.entries(options.tweetsById ?? {})) {
      this.tweetsById.set(tweetId, payload);
    }
    for (const [username, payload] of Object.entries(
      options.profilesByUsername ?? {},
    )) {
      this.profilesByUsername.set(username, payload);
    }

    const tweetFixture = loadTweetVideoTranscriptFixture();
    this.tweetsById.set(tweetFixture.tweetId, tweetFixture.tweetPayload);
  }

  setTweet(params: { tweetId: string; payload: unknown }) {
    this.tweetsById.set(params.tweetId, params.payload);
  }

  async fetchBroadcast(
    broadcastId: string,
  ): ReturnType<TwitterServiceInterface["fetchBroadcast"]> {
    if (this.options.fetchBroadcast) {
      return this.options.fetchBroadcast(broadcastId);
    }

    throw new Error(
      `Unexpected TestTwitterService.fetchBroadcast call for broadcastId "${broadcastId}"`,
    );
  }

  async fetchTweet(tweetId: string): Promise<unknown> {
    if (this.options.fetchTweet) {
      return this.options.fetchTweet(tweetId);
    }

    if (this.tweetsById.has(tweetId)) {
      return this.tweetsById.get(tweetId);
    }

    if (this.options.strictUnexpectedCalls) {
      throw new Error(
        `Unexpected TestTwitterService.fetchTweet call for tweetId "${tweetId}"`,
      );
    }

    return buildDefaultTweetPayload(tweetId);
  }

  setUserProfile(params: { username: string; payload: unknown }) {
    this.profilesByUsername.set(params.username, params.payload);
  }

  async fetchUserProfileByUsername(username: string): Promise<unknown> {
    if (this.options.fetchUserProfileByUsername) {
      return this.options.fetchUserProfileByUsername(username);
    }

    return (
      this.profilesByUsername.get(username) ??
      buildDefaultTwitterProfilePayload(username)
    );
  }

  async fetchRemoteImageAsset(
    _sourceUrl: string,
  ): Promise<
    Awaited<ReturnType<TwitterServiceInterface["fetchRemoteImageAsset"]>>
  > {
    return {
      bytes: ONE_PIXEL_PNG_BYTES,
      contentType: "image/png",
    };
  }

  async resolveTcoUrl(
    url: string,
  ): ReturnType<TwitterServiceInterface["resolveTcoUrl"]> {
    if (this.options.resolveTcoUrl) {
      return this.options.resolveTcoUrl(url);
    }

    return url;
  }

  async fetchPublicXUserProfileByUsername(
    username: string,
  ): ReturnType<TwitterServiceInterface["fetchPublicXUserProfileByUsername"]> {
    if (this.options.fetchPublicXUserProfileByUsername) {
      return this.options.fetchPublicXUserProfileByUsername(username);
    }

    if (
      this.profilesByUsername.has(username) ||
      this.options.fetchUserProfileByUsername
    ) {
      const profile = parseTwitterProfilePayload(
        await this.fetchUserProfileByUsername(username),
      );
      return {
        id: profile.author_id,
        name: profile.author_name,
        username: profile.author_handle,
        description: profile.description,
        bioLinks: profile.bio_links,
        profileImageUrl:
          profile.media.find((entry) => entry.type === "avatar")
            ?.original_url ?? null,
        profileBannerUrl:
          profile.media.find((entry) => entry.type === "banner")
            ?.original_url ?? null,
      };
    }

    return {
      id: `x-public-${username.replace(/^@/, "")}`,
      name: username.replace(/^@/, "") || null,
      username: username.replace(/^@/, "") || null,
      description: null,
      profileImageUrl: null,
    };
  }

  async fetchPublicXUserProfileByUserId(
    userId: string,
  ): ReturnType<TwitterServiceInterface["fetchPublicXUserProfileByUserId"]> {
    if (this.options.fetchPublicXUserProfileByUserId) {
      return this.options.fetchPublicXUserProfileByUserId(userId);
    }

    return {
      id: userId,
      name: `X User ${userId}`,
      username: `x_user_${userId}`,
      description: null,
      profileImageUrl: null,
    };
  }

  async fetchAuthenticatedUserProfile(
    params: Parameters<
      TwitterServiceInterface["fetchAuthenticatedUserProfile"]
    >[0],
  ): ReturnType<TwitterServiceInterface["fetchAuthenticatedUserProfile"]> {
    if (this.options.fetchAuthenticatedUserProfile) {
      return this.options.fetchAuthenticatedUserProfile(params);
    }

    if (this.options.authenticatedUserProfile) {
      return this.options.authenticatedUserProfile;
    }

    return {
      id: "test-twitter-user",
      name: "Test Twitter User",
      username: "test_user",
      description: "Test Twitter bio",
      profileImageUrl: "https://x.example/test-avatar.jpg",
    };
  }
}

export class TestTwitterBotService implements TwitterBotServiceInterface {
  constructor(private options: TestTwitterBotServiceOptions = {}) {}

  getWebhookCrcResponseToken(crcToken: string): string {
    return (
      this.options.getWebhookCrcResponseToken?.(crcToken) ??
      `sha256=test-${crcToken}`
    );
  }

  verifyWebhookSignature(
    rawBody: string,
    signatureHeader: string | null,
  ): boolean {
    return (
      this.options.verifyWebhookSignature?.(rawBody, signatureHeader) ?? true
    );
  }

  createPost(params: {
    text: string;
    inReplyToTweetId?: string;
  }): Effect.Effect<{ id: string }, unknown> {
    return Effect.tryPromise({
      try: async () =>
        this.options.createPost?.(params) ?? {
          id: `test-post-${Math.max(1, params.text.length)}`,
        },
      catch: (error) => error,
    });
  }
}
