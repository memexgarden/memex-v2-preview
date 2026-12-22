import { SafeOutboundRequestService } from "../../core/services/safe-outbound-request-service";
import { sniffRasterImageMimeType } from "~/features/core/utils/raster-image/types";
import type {
  FetchRedditPostByUrlResult,
  FetchSubredditByNameResult,
  Reddit3PostResponse,
  Reddit3RateLimitInfo,
  RedditFetchResponse,
  RedditRemoteAsset,
  RedditServiceInterface,
  RedditSubredditInfoResponse,
  UnsavedRedditContentEntity,
  UnsavedSubredditContentEntity,
} from "../types";
import { RedditShareUrlResolutionError } from "../utils/reddit-share-url-resolution-error";
import {
  getRedditMediaBaseUrl,
  parseRedditAudioFileFromDashManifest,
  parseRedditAudioFileFromHlsManifest,
} from "../utils/reddit-audio-manifests";
import {
  isResolvedRedditPostUrl,
  normalizeRedditShareRedirectLocation,
  shouldResolveRedditShareUrl,
} from "../utils/reddit-share-urls";

export type {
  RedditFetchResponse,
  Reddit3RateLimitInfo,
  Reddit3PostResponse,
  FetchRedditPostByUrlResult,
  RedditSubredditInfoResponse,
  FetchSubredditByNameResult,
  RedditRemoteAsset,
  UnsavedRedditContentEntity,
  UnsavedSubredditContentEntity,
} from "../types";

const REDDIT_ASSET_MAX_BYTES = 256 * 1024 * 1024;
const REDDIT_ASSET_TIMEOUT_MS = 2 * 60 * 1000;
const REDDIT_MANIFEST_MAX_BYTES = 2 * 1024 * 1024;
const REDDIT_SHARE_URL_FETCH_TIMEOUT_MS = 15_000;
const SOCIAL_PROVIDER_ADAPTER_REQUIRED_MESSAGE =
  "Reddit social acquisition must be supplied by the configured social-provider adapter";
const REDDIT_SHARE_URL_FETCH_HEADERS = {
  accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "accept-language": "en-US,en;q=0.9",
  "cache-control": "no-cache",
  pragma: "no-cache",
  "user-agent": "Mozilla/5.0 (compatible; MemexBot/1.0; +https://memex.garden)",
};

function sniffRedditVideoMimeType(bytes: Uint8Array): string | null {
  const startsWithBytes = (offset: number, expected: readonly number[]) =>
    expected.every((value, index) => bytes[offset + index] === value);

  if (startsWithBytes(4, [0x66, 0x74, 0x79, 0x70])) return "video/mp4";
  if (startsWithBytes(0, [0x1a, 0x45, 0xdf, 0xa3])) return "video/webm";
  return null;
}

export class RedditService implements RedditServiceInterface {
  private readonly outbound = new SafeOutboundRequestService((input, init) =>
    fetch(input, init),
  );

  async fetchRedditPost(_permalink: string): Promise<RedditFetchResponse> {
    throw new Error(SOCIAL_PROVIDER_ADAPTER_REQUIRED_MESSAGE);
  }

  async fetchPostByUrl(_url: string): Promise<FetchRedditPostByUrlResult> {
    throw new Error(SOCIAL_PROVIDER_ADAPTER_REQUIRED_MESSAGE);
  }

  async fetchRemoteAsset(sourceUrl: string): Promise<RedditRemoteAsset> {
    const response = await this.outbound.fetchResponse(sourceUrl, {
      allowedProtocols: ["http:", "https:"],
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36",
      },
      maxResponseBytes: REDDIT_ASSET_MAX_BYTES,
      timeoutMs: REDDIT_ASSET_TIMEOUT_MS,
    });

    if (!response.ok) {
      throw new Error(
        `Failed to fetch remote Reddit asset (status ${response.status})`,
      );
    }

    const bytes = new Uint8Array(await response.arrayBuffer());
    const contentType =
      sniffRasterImageMimeType(bytes) ?? sniffRedditVideoMimeType(bytes);
    if (!contentType) {
      throw new Error("Remote Reddit asset is not a supported media type");
    }

    return { bytes, contentType };
  }

  async resolveVideoAudioFileUrl(
    videoUrl: string | undefined,
  ): Promise<string | undefined> {
    const mediaBaseUrl = getRedditMediaBaseUrl(videoUrl);
    if (!mediaBaseUrl) {
      return undefined;
    }

    for (const [manifestPath, parser] of [
      ["DASHPlaylist.mpd", parseRedditAudioFileFromDashManifest] as const,
      ["HLSPlaylist.m3u8", parseRedditAudioFileFromHlsManifest] as const,
    ]) {
      try {
        const manifestUrl = `${mediaBaseUrl}/${manifestPath}`;
        const response = await this.outbound.fetchText(manifestUrl, {
          allowedProtocols: ["http:", "https:"],
          maxResponseBytes: REDDIT_MANIFEST_MAX_BYTES,
        });
        if (response.status < 200 || response.status >= 300) {
          continue;
        }

        const audioFileUrl = parser({
          manifest: response.body,
          manifestUrl,
        });
        if (audioFileUrl) {
          return audioFileUrl;
        }
      } catch {
        continue;
      }
    }

    return undefined;
  }

  async resolveShareUrl(url: string): Promise<string> {
    if (!shouldResolveRedditShareUrl(url)) {
      return url;
    }

    const resolveFromManualRedirect = async (): Promise<string | undefined> => {
      const abortController = new AbortController();
      const timeout = setTimeout(
        () => abortController.abort(),
        REDDIT_SHARE_URL_FETCH_TIMEOUT_MS,
      );

      try {
        const response = await fetch(url, {
          method: "GET",
          redirect: "manual",
          headers: REDDIT_SHARE_URL_FETCH_HEADERS,
          signal: abortController.signal,
        });
        const resolvedUrl = normalizeRedditShareRedirectLocation(
          response.headers.get("location"),
          url,
        );

        return resolvedUrl && isResolvedRedditPostUrl(resolvedUrl)
          ? resolvedUrl
          : undefined;
      } finally {
        clearTimeout(timeout);
      }
    };

    try {
      const abortController = new AbortController();
      const timeout = setTimeout(
        () => abortController.abort(),
        REDDIT_SHARE_URL_FETCH_TIMEOUT_MS,
      );
      let response: Response;

      try {
        response = await fetch(url, {
          method: "GET",
          redirect: "follow",
          headers: REDDIT_SHARE_URL_FETCH_HEADERS,
          signal: abortController.signal,
        });
      } finally {
        clearTimeout(timeout);
      }

      const resolvedUrl = response.url?.trim();

      if (resolvedUrl && isResolvedRedditPostUrl(resolvedUrl)) {
        return resolvedUrl;
      }

      if (!resolvedUrl || shouldResolveRedditShareUrl(resolvedUrl)) {
        const manuallyResolvedUrl = await resolveFromManualRedirect();
        if (manuallyResolvedUrl) {
          return manuallyResolvedUrl;
        }
      }

      throw new RedditShareUrlResolutionError(
        `Reddit share URL did not resolve to a post URL: ${url}`,
        response.status,
      );
    } catch (error) {
      if (error instanceof RedditShareUrlResolutionError) {
        throw error;
      }
      throw new RedditShareUrlResolutionError(
        `Failed to resolve Reddit share URL: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  async fetchSubredditByName(
    _name: string,
  ): Promise<FetchSubredditByNameResult> {
    throw new Error(SOCIAL_PROVIDER_ADAPTER_REQUIRED_MESSAGE);
  }
}
