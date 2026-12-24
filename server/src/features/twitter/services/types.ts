import type { Effect } from "effect";
import type { SaveContentProvider } from "@app/common/features/page-interactions/handlers/types";
import type {
  XCredentialSetupEnvelope,
  XCredentialSetupSaveInput,
} from "@app/common/features/twitter/utils/credential-setup";
import type {
  TwitterAuthenticatedUserProfile,
  TwitterBroadcast,
  TwitterRemoteImageAsset,
} from "../types";

export type {
  TwitterBroadcast,
  TwitterRemoteImageAsset,
  TwitterAuthenticatedUserProfile,
} from "../types";

/** Requests that go to X or RapidAPI without the social content provider. */
export interface DirectTwitterServiceInterface {
  fetchBroadcastEffect(
    broadcastId: string,
  ): Effect.Effect<TwitterBroadcast, unknown>;
  fetchTweetEffect(
    tweetId: string,
    params?: { bearerToken?: string; provider?: SaveContentProvider },
  ): Effect.Effect<unknown, unknown>;
  fetchUserProfileByUsernameEffect(
    username: string,
    params?: { provider?: SaveContentProvider },
  ): Effect.Effect<unknown, unknown>;
  resolveTcoUrlEffect(url: string): Effect.Effect<string, unknown>;
  fetchPublicXUserProfileByUsernameEffect(
    username: string,
    params?: { bearerToken?: string; provider?: SaveContentProvider },
  ): Effect.Effect<TwitterAuthenticatedUserProfile, unknown>;
  fetchRemoteImageAssetEffect(
    sourceUrl: string,
  ): Effect.Effect<TwitterRemoteImageAsset, unknown>;
}

export interface XCredentialSetupServiceInterface {
  prepare(userId: string): Promise<XCredentialSetupEnvelope>;
  decrypt(
    userId: string,
    input: XCredentialSetupSaveInput,
  ): Effect.Effect<unknown, Error>;
}
