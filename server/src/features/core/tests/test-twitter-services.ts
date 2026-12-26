import { Effect } from "effect";
import type {
  TwitterAuthenticatedUserProfile,
  TwitterServiceInterface,
} from "../../twitter/types";
import { parseTwitterProfilePayload } from "../../twitter/utils/parse-twitter-profile-payload";
import { loadTweetVideoTranscriptFixture } from "../../twitter/testing/fixtures";
import type { TwitterBotServiceInterface } from "../../twitter-bot/services/types";
import { attempt } from "../utils/attempt";
import {
  ONE_PIXEL_GIF_DATA_URL,
  ONE_PIXEL_PNG_BYTES,
} from "./test-service-images";

const DEFAULT_TWEET_CREATED_AT = "Mon Sep 24 03:35:21 +0000 2012";

type TwitterAnswer<Name extends keyof TwitterServiceInterface> = Effect.Success<
  ReturnType<TwitterServiceInterface[Name]>
>;

/** The tests answer with a Promise. The Service gives it as an Effect. */
type PromiseAnswers = {
  [Name in keyof TwitterServiceInterface]: (
    ...input: Parameters<TwitterServiceInterface[Name]>
  ) => Promise<TwitterAnswer<Name>>;
};

export type TestTwitterServiceOptions = Partial<
  Omit<PromiseAnswers, "fetchTweet" | "fetchRemoteImageAsset">
> & {
  tweetsById?: Record<string, unknown>;
  profilesByUsername?: Record<string, unknown>;
  authenticatedUserProfile?: TwitterAnswer<"fetchAuthenticatedUserProfile">;
  strictUnexpectedCalls?: boolean;
  fetchTweet?: (tweetId: string) => Promise<unknown>;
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

  fetchBroadcast(broadcastId: string) {
    return attempt(async () => {
      if (this.options.fetchBroadcast) {
        return this.options.fetchBroadcast(broadcastId);
      }
      throw new Error(
        `Unexpected TestTwitterService.fetchBroadcast call for broadcastId "${broadcastId}"`,
      );
    });
  }

  fetchTweet(tweetId: string) {
    return attempt(() => this.readTweet(tweetId));
  }

  private async readTweet(tweetId: string): Promise<unknown> {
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

  fetchRemoteImageAsset(_sourceUrl: string) {
    return Effect.succeed({
      bytes: ONE_PIXEL_PNG_BYTES,
      contentType: "image/png",
    });
  }

  resolveTcoUrl(url: string) {
    return attempt(async () => this.options.resolveTcoUrl?.(url) ?? url);
  }

  fetchPublicXUserProfileByUsername(username: string) {
    return attempt(() => this.readPublicProfile(username));
  }

  private async readPublicProfile(
    username: string,
  ): Promise<TwitterAuthenticatedUserProfile> {
    if (this.options.fetchPublicXUserProfileByUsername) {
      return this.options.fetchPublicXUserProfileByUsername(username);
    }

    if (this.profilesByUsername.has(username)) {
      const profile = parseTwitterProfilePayload(
        this.profilesByUsername.get(username),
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

  fetchPublicXUserProfileByUserId(userId: string) {
    return attempt(
      async () =>
        this.options.fetchPublicXUserProfileByUserId?.(userId) ?? {
          id: userId,
          name: `X User ${userId}`,
          username: `x_user_${userId}`,
          description: null,
          profileImageUrl: null,
        },
    );
  }

  fetchAuthenticatedUserProfile(params: { accessToken: string }) {
    return attempt(
      async () =>
        this.options.fetchAuthenticatedUserProfile?.(params) ??
        this.options.authenticatedUserProfile ?? {
          id: "test-twitter-user",
          name: "Test Twitter User",
          username: "test_user",
          description: "Test Twitter bio",
          profileImageUrl: "https://x.example/test-avatar.jpg",
        },
    );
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
