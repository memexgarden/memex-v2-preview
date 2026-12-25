import {
  resolveSocialContentProviderConfig,
  type EnvironmentReader,
} from "./utils/provider-config";

export function getSocialContentProviderCapabilities(
  readEnvironment?: EnvironmentReader,
): MemexSocialProviderCapabilities {
  const config = resolveSocialContentProviderConfig(readEnvironment);
  const configured = config.mode !== "disabled";

  return {
    mode: config.mode,
    operations: configured ? config.operations : [],
    configured,
  };
}

import type { Effect } from "effect";
import type { ProviderResponseRecording } from "@app/common/features/content-api/types";
import type {
  MemexSocialProviderCapabilities,
  MemexSocialProviderMode,
  MemexSocialOperation,
} from "@app/common/features/self-hosting/types";
import type { RumbleServiceInterface } from "../rumble/types";
import type {
  YoutubeChannelServiceInterface,
  YoutubeTranscriptServiceInterface,
} from "../youtube/types";

export type SocialContentProviderAcquireOptions = {
  upstreamBearerToken?: string;
};

/** A stop of the Effect also stops the provider request. */
export type AcquireSocialContentEffect = (
  operation: MemexSocialOperation,
  input: Record<string, string>,
  options?: SocialContentProviderAcquireOptions,
) => Effect.Effect<unknown, unknown>;

/** The platform services that the social provider supplies by itself. */
export type SocialContentPlatformServiceInterface = Pick<
  RumbleServiceInterface,
  "fetchVideo" | "fetchChannel"
> &
  YoutubeChannelServiceInterface &
  Required<YoutubeTranscriptServiceInterface>;

/**
 * Records what the social provider answered while memex.garden fetches a URL,
 * and answers from that recording while another server saves the same URL.
 */
export interface ProviderResponseTape {
  acquireThroughTape: (
    operation: MemexSocialOperation,
    input: Record<string, string>,
    live: () => Effect.Effect<unknown, unknown>,
  ) => Effect.Effect<unknown, unknown>;
  /** The mode whose answers the provider gives now: the recording's during a replay. */
  currentProviderMode: (
    configuredMode: MemexSocialProviderMode,
  ) => MemexSocialProviderMode;
  isReplayingProviderResponses: () => boolean;
  recordProviderResponses: <T>(
    providerMode: MemexSocialProviderMode,
    run: () => Promise<T>,
  ) => Promise<{ result: T; recording: ProviderResponseRecording }>;
  replayProviderResponses: <T>(
    recording: ProviderResponseRecording,
    run: () => Promise<T>,
  ) => Promise<T>;
}

/**
 * Where mode `memex` gets its content: the bundler that memex.garden
 * configures by env, or memex.garden's content API, paid with the
 * memex.garden account of the server.
 */
export type MemexSocialSource = "bundler" | "memex-garden";
