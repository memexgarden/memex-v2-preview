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
import type { ScraperServiceInterface } from "../scrapers/types";
import type {
  YoutubeChannelServiceInterface,
  YoutubeTranscriptServiceInterface,
} from "../youtube/types";

export type SocialContentProviderAcquireOptions = {
  upstreamBearerToken?: string;
};

export type AcquireSocialContent = (
  operation: MemexSocialOperation,
  input: Record<string, string>,
  options?: SocialContentProviderAcquireOptions,
) => Promise<unknown>;

/** A stop of the Effect also stops the provider request. */
export type AcquireSocialContentEffect = (
  ...input: Parameters<AcquireSocialContent>
) => Effect.Effect<unknown, unknown>;

export interface SocialContentProviderServiceInterface {
  acquire: AcquireSocialContent;
}

/** The platform services that the social provider supplies by itself. */
export type SocialContentPlatformServiceInterface =
  SocialContentProviderServiceInterface &
    Pick<RumbleServiceInterface, "fetchVideo" | "fetchChannel"> &
    Required<
      Pick<
        YoutubeChannelServiceInterface,
        | "searchChannels"
        | "fetchChannelInfo"
        | "fetchChannelVideoPage"
        | "fetchChannelVideos"
      >
    > &
    Required<
      Pick<
        YoutubeTranscriptServiceInterface,
        "fetchVideoInfo" | "fetchTranscript" | "fetchAudio"
      >
    > &
    Pick<ScraperServiceInterface, "fetchJSON">;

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
  /** Stops the provider requests of the current recording. */
  recordingSignal: () => AbortSignal | undefined;
  recordProviderResponses: <T>(
    providerMode: MemexSocialProviderMode,
    run: () => Promise<T>,
    signal?: AbortSignal,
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
