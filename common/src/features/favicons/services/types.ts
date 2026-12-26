import type { Effect } from "effect";

export interface FaviconManifest {
  icons?: FaviconManifestIcon[];
}

interface FaviconManifestIcon {
  src: string;
  type?: string;
  sizes?: string;
}

/** A request stops with its caller. */
export interface FaviconDiscoveryServiceInterface {
  fetchDuckDuckGoIconUrl(url: string): Effect.Effect<string | null, unknown>;
  fetchPageHtml(url: string): Effect.Effect<string | null>;
  fetchManifest(url: string): Effect.Effect<FaviconManifest | null>;
  fetchFaviconData(
    url: string,
    options: { acceptKnownImageExtension: boolean; logFailures?: boolean },
  ): Effect.Effect<string | null>;
  verifyFaviconUrl(url: string): Effect.Effect<boolean>;
}
