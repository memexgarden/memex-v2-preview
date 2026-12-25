import type { Effect } from "effect";
import type {
  ContentApiMode,
  FetchedSocialContent,
  GetContentOutput,
  ProviderResponseRecording,
} from "@app/common/features/content-api/types";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { MemexPrices } from "@app/common/features/memex-services/types";
import type { FunctionHandlerDeps } from "../core/handlers/types";
import type { RumbleChannelData } from "../rumble/types";
import type { ContentFetchStorageInterface } from "./storage/types";

type Entity = Partial<ContentEntity>;

export type GetContentParams = {
  userId: string;
  url: string;
  mode: ContentApiMode;
  signal: AbortSignal;
  invokeRegisteredFunction?: FunctionHandlerDeps["invokeRegisteredFunction"];
};

export type FetchSocialContentDependencies = {
  storage: Pick<ContentFetchStorageInterface, "save">;
  // A self-hosted server does not charge its own users, as for saves.
  selfHosted: boolean;
  billing: {
    assertCanStartSaveStep: (
      userId: string,
      requiredUsageMicros: number,
    ) => Promise<void>;
    chargeUsageBalance: (params: {
      userId: string;
      usageMicros: number;
      action: string;
      details: Record<string, unknown>;
    }) => Promise<unknown>;
  };
  recordProviderResponses: <T>(
    work: Effect.Effect<T, unknown>,
  ) => Effect.Effect<
    { result: T; recording: ProviderResponseRecording },
    unknown
  >;
  providers: {
    getTweetSaveData: (params: {
      tweetId: string;
      userId: string;
    }) => Effect.Effect<
      {
        entity: Entity & { author_handle?: string | null };
        quotedTweetExternalId?: string | null;
      },
      unknown
    >;
    getTwitterProfileData: (params: {
      username: string;
      userId: string;
    }) => Effect.Effect<Entity, unknown>;
    getYoutubeMetadata: (params: {
      userId: string;
      youtubeId: string;
    }) => Effect.Effect<
      Entity & {
        channel_id?: string | null;
        channel_title?: string | null;
      },
      unknown
    >;
    getYoutubeCaptions: (params: {
      userId: string;
      youtubeId: string;
    }) => Effect.Effect<Entity, unknown>;
    getTiktokVideoCoreData: (
      externalId: string,
    ) => Effect.Effect<Entity, unknown>;
    getInstagramPostData: (params: {
      sourceUrl: string;
      shortcode: string;
    }) => Effect.Effect<Entity & { author_handle?: string | null }, unknown>;
    getInstagramProfileData: (params: {
      sourceUrl?: string;
      handle: string;
    }) => Effect.Effect<Entity, unknown>;
    getFacebookPostData: (params: {
      sourceUrl: string;
      sourceExternalId?: string;
    }) => Effect.Effect<Entity, unknown>;
    getLinkedInPostSaveData: (
      url: string,
    ) => Effect.Effect<
      { entity: Entity; quotedPostUrl?: string | null },
      unknown
    >;
    getLinkedInProfileSaveData: (url: string) => Effect.Effect<Entity, unknown>;
    getLinkedInCompanySaveData: (url: string) => Effect.Effect<Entity, unknown>;
    fetchRedditPostByUrl: (
      url: string,
    ) => Effect.Effect<
      { entity: Entity & { subreddit_name?: string | null } },
      unknown
    >;
    fetchRedditSubredditByName: (
      subredditName: string,
    ) => Effect.Effect<{ entity: Entity }, unknown>;
    getRumbleVideoSaveData: (
      url: string,
    ) => Effect.Effect<Entity & { author_url?: string | null }, unknown>;
    fetchRumbleChannel: (
      channelUrl: string,
    ) => Effect.Effect<RumbleChannelData, unknown>;
  };
};

export type ContentApiWorkflow = {
  fetchSocialContent: {
    executeEffect: (params: {
      userId: string;
      url: string;
    }) => Effect.Effect<FetchedSocialContent, unknown>;
  };
  getContent: {
    execute(params: GetContentParams): Effect.Effect<GetContentOutput, unknown>;
  };
  memexGardenContent: {
    execute<T>(params: {
      urls: string[];
      signal: AbortSignal;
      run: () => Promise<T>;
    }): Effect.Effect<T, unknown>;
  };
  prices: { read(): Effect.Effect<MemexPrices, Error> };
};
