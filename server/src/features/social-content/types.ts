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

import type {
  MemexSocialProviderCapabilities,
  MemexSocialOperation,
} from "@app/common/features/self-hosting/types";

export type SocialContentProviderAcquireOptions = {
  upstreamBearerToken?: string;
};

export type AcquireSocialContent = (
  operation: MemexSocialOperation,
  input: Record<string, string>,
  options?: SocialContentProviderAcquireOptions,
) => Promise<unknown>;

export interface SocialContentProviderServiceInterface {
  acquire: AcquireSocialContent;
}

/**
 * Where mode `memex` gets its content: the bundler that memex.garden
 * configures by env, or memex.garden's content API, paid with the
 * memex.garden account of the server.
 */
export type MemexSocialSource = "bundler" | "memex-garden";
