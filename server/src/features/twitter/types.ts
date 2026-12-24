import type { SaveContentProvider } from "@app/common/features/page-interactions/handlers/types";
import type { Effect } from "effect";
import type {
  TwitterProfileBioLink,
  TweetContentEntity,
} from "@app/common/features/page-interactions/types";

import type {
  XDeveloperCredentialInput,
  XDeveloperCredentialStatus,
} from "@app/common/features/twitter/types";
import type { FunctionHandlerDeps } from "../core/handlers/types";
import type { XCredentialSetupLogic } from "./logic/x-credential-setup-logic";
import type {
  TwitterVideoTranscriptInput,
  TwitterVideoTranscriptLogic,
} from "./logic/twitter-video-transcript-logic";
import type { TwitterContentEnrichmentCollaborators } from "./utils/content-enrichment";

export interface TwitterServiceInterface {
  fetchBroadcast(broadcastId: string): Promise<TwitterBroadcast>;
  fetchTweet(
    tweetId: string,
    params?: {
      bearerToken?: string;
      provider?: SaveContentProvider;
    },
  ): Promise<unknown>;
  fetchUserProfileByUsername(
    username: string,
    params?: { provider?: SaveContentProvider },
  ): Promise<unknown>;
  resolveTcoUrl(url: string): Promise<string>;
  fetchPublicXUserProfileByUsername(
    username: string,
    params?: { bearerToken?: string; provider?: SaveContentProvider },
  ): Promise<TwitterAuthenticatedUserProfile>;
  fetchPublicXUserProfileByUserId(
    userId: string,
    params?: { bearerToken?: string },
  ): Promise<TwitterAuthenticatedUserProfile>;
  fetchAuthenticatedUserProfile(params: {
    accessToken: string;
  }): Promise<TwitterAuthenticatedUserProfile>;
  fetchRemoteImageAsset(sourceUrl: string): Promise<TwitterRemoteImageAsset>;
  fetchBroadcastEffect?(
    broadcastId: string,
  ): Effect.Effect<TwitterBroadcast, unknown>;
  fetchTweetEffect?(
    tweetId: string,
    params?: {
      bearerToken?: string;
      provider?: SaveContentProvider;
    },
  ): Effect.Effect<unknown, unknown>;
  fetchUserProfileByUsernameEffect?(
    username: string,
    params?: { provider?: SaveContentProvider },
  ): Effect.Effect<unknown, unknown>;
  resolveTcoUrlEffect?(url: string): Effect.Effect<string, unknown>;
  fetchPublicXUserProfileByUsernameEffect?(
    username: string,
    params?: { bearerToken?: string; provider?: SaveContentProvider },
  ): Effect.Effect<TwitterAuthenticatedUserProfile, unknown>;
  fetchPublicXUserProfileByUserIdEffect?(
    userId: string,
    params?: { bearerToken?: string },
  ): Effect.Effect<TwitterAuthenticatedUserProfile, unknown>;
  fetchAuthenticatedUserProfileEffect?(params: {
    accessToken: string;
  }): Effect.Effect<TwitterAuthenticatedUserProfile, unknown>;
  fetchRemoteImageAssetEffect?(
    sourceUrl: string,
  ): Effect.Effect<TwitterRemoteImageAsset, unknown>;
}

export interface TwitterBroadcast {
  state: string;
  availableForReplay: boolean;
  playbackUrl: string;
  duration?: number;
}

export type TwitterRemoteImageAsset = {
  bytes: Uint8Array;
  contentType: string;
};

export interface TwitterAuthenticatedUserProfile {
  id: string;
  name: string | null;
  username: string | null;
  description: string | null;
  bioLinks?: TwitterProfileBioLink[];
  profileImageUrl: string | null;
  profileBannerUrl?: string | null;
}

export type { TwitterContentEnrichmentCollaborators } from "./utils/content-enrichment";

export type XOwnKeys = {
  // App-only token of the user's app; derived from the API key and secret
  // when the user did not paste one.
  bearerToken: string;
  // User-context values. Missing only for credentials saved before the four
  // values were required; user-context work then fails instead of falling
  // back to Memex's keys.
  oauth1: {
    apiKey: string;
    apiKeySecret: string;
    accessToken: string;
    accessTokenSecret: string;
  } | null;
};

export type UserXApiAccess =
  { source: "memex" } | { source: "own_keys"; keys: XOwnKeys };

export class XOwnKeysUnavailableError extends Error {
  constructor(
    message: string,
    /** The status of X's answer, when X was asked. */
    readonly status?: number,
  ) {
    super(message);
    this.name = "XOwnKeysUnavailableError";
  }
}

export interface XOwnKeysServiceInterface {
  requestAppBearerTokenEffect(params: {
    apiKey: string;
    apiKeySecret: string;
    fetch: typeof globalThis.fetch;
  }): Effect.Effect<string, unknown>;
  getAuthenticatedAccountEffect(params: {
    oauth1: NonNullable<XOwnKeys["oauth1"]>;
    fetch: typeof globalThis.fetch;
  }): Effect.Effect<{ xUserId: string; username: string }, unknown>;
}

/** The requests of `XOwnKeysServiceInterface` as Promises, for X work that is not an Effect. */
export interface XOwnKeysRequests {
  requestAppBearerToken(params: {
    apiKey: string;
    apiKeySecret: string;
    fetch: typeof globalThis.fetch;
  }): Promise<string>;
  getAuthenticatedAccount(params: {
    oauth1: NonNullable<XOwnKeys["oauth1"]>;
    fetch: typeof globalThis.fetch;
  }): Promise<{ xUserId: string; username: string }>;
}

export type ResolveUserXApiAccess =
  typeof import("./utils/user-x-api-access").resolveUserXApiAccess;

export type TwitterWorkflow = Pick<
  import("./logic/twitter-logic").TwitterLogic,
  | "fetchTweet"
  | "getTwitterProfileData"
  | "hasTwitterImageAsset"
  | "uploadTwitterImageAsset"
  | "uploadTwitterProfileImageAsset"
> & {
  enrichTweetVideosWithTranscripts(
    params: TwitterVideoTranscriptInput & {
      deps: FunctionHandlerDeps;
      contentEnrichment: TwitterContentEnrichmentCollaborators;
    },
  ): ReturnType<TwitterVideoTranscriptLogic["enrich"]>;
  parseTweetPayload: typeof import("./utils/parse-tweet-payload").parseTweetPayload;
  resolveUserXApiAccess: ResolveUserXApiAccess;
  resolveBroadcastReplay: import("./logic/twitter-broadcast-logic").TwitterBroadcastLogic["resolveReplay"];
  manageXDeveloperCredentials(
    input: ManageXDeveloperCredentialsInput,
    deps: FunctionHandlerDeps,
  ): Promise<ManageXDeveloperCredentialsOutput>;
  credentialSetup: {
    status: XCredentialSetupLogic["status"];
    prepare: XCredentialSetupLogic["prepare"];
    save(
      input: Record<string, unknown>,
      deps: FunctionHandlerDeps,
    ): ReturnType<XCredentialSetupLogic["save"]>;
  };
};

export type ManageXDeveloperCredentialsInput =
  | { action: "get" }
  | { action: "save"; credentials: XDeveloperCredentialInput }
  | { action: "remove" };

export interface ManageXDeveloperCredentialsOutput {
  credential: XDeveloperCredentialStatus;
}

export type TweetSaveData = {
  entity: TweetContentEntity;
  quotedTweetExternalId?: string;
};

export type LinkedPostOperations = {
  syncSavedSocialPostTargets: (params: {
    deps: FunctionHandlerDeps;
    postId: string;
    libraryId: string;
    tweet?: Partial<TweetContentEntity>;
  }) => Promise<void>;
};
