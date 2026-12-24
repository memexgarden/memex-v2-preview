import { Effect } from "effect";
import type { SafeOutboundRequestServiceInterface } from "../../core/services/types";
import { sniffRasterImageMimeType } from "~/features/core/utils/raster-image/types";
import type { DirectRedditServiceInterface, RedditRemoteAsset } from "../types";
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

const REDDIT_ASSET_MAX_BYTES = 256 * 1024 * 1024;
const REDDIT_ASSET_TIMEOUT_MS = 2 * 60 * 1000;
const REDDIT_MANIFEST_MAX_BYTES = 2 * 1024 * 1024;
const REDDIT_SHARE_URL_FETCH_TIMEOUT_MS = 15_000;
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

export class RedditService implements DirectRedditServiceInterface {
  constructor(
    private readonly deps: { outbound: SafeOutboundRequestServiceInterface },
  ) {}

  fetchRemoteAssetEffect(
    sourceUrl: string,
  ): Effect.Effect<RedditRemoteAsset, unknown> {
    return this.deps.outbound
      .readResponseEffect(
        sourceUrl,
        {
          allowedProtocols: ["http:", "https:"],
          headers: {
            "User-Agent":
              "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36",
          },
          maxResponseBytes: REDDIT_ASSET_MAX_BYTES,
          timeoutMs: REDDIT_ASSET_TIMEOUT_MS,
        },
        (response) =>
          response.ok
            ? Effect.tryPromise({
                try: () => response.arrayBuffer(),
                catch: (error) => error,
              })
            : Effect.fail(
                new Error(
                  `Failed to fetch remote Reddit asset (status ${response.status})`,
                ),
              ),
      )
      .pipe(
        Effect.flatMap((body) => {
          const bytes = new Uint8Array(body);
          const contentType =
            sniffRasterImageMimeType(bytes) ?? sniffRedditVideoMimeType(bytes);
          return contentType
            ? Effect.succeed({ bytes, contentType })
            : Effect.fail(
                new Error("Remote Reddit asset is not a supported media type"),
              );
        }),
      );
  }

  resolveVideoAudioFileUrlEffect(
    videoUrl: string | undefined,
  ): Effect.Effect<string | undefined> {
    return Effect.gen({ self: this }, function* () {
      const mediaBaseUrl = getRedditMediaBaseUrl(videoUrl);
      if (!mediaBaseUrl) return undefined;

      for (const [manifestPath, parser] of [
        ["DASHPlaylist.mpd", parseRedditAudioFileFromDashManifest] as const,
        ["HLSPlaylist.m3u8", parseRedditAudioFileFromHlsManifest] as const,
      ]) {
        const manifestUrl = `${mediaBaseUrl}/${manifestPath}`;
        const audioFileUrl = yield* this.deps.outbound
          .fetchTextEffect(manifestUrl, {
            allowedProtocols: ["http:", "https:"],
            maxResponseBytes: REDDIT_MANIFEST_MAX_BYTES,
          })
          .pipe(
            Effect.flatMap(({ status, body }) =>
              Effect.try({
                try: () =>
                  status < 200 || status >= 300
                    ? undefined
                    : parser({ manifest: body, manifestUrl }),
                catch: (error) => error,
              }),
            ),
            // The next manifest can still have the audio file.
            Effect.catch(() => Effect.succeed(undefined)),
          );
        if (audioFileUrl) return audioFileUrl;
      }
      return undefined;
    });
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
}
