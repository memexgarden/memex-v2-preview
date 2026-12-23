import {
  isHostOnDomain,
  parseUrlWithDefaultHttps,
} from "@app/common/features/core/utils/url-utils/url-host";

/** A TikTok URL; a path such as an author link's `/@name` is on TikTok. */
function parseTikTokUrl(url: string): URL | undefined {
  let parsed: URL | null;
  try {
    parsed = url.startsWith("/")
      ? new URL(url, "https://www.tiktok.com")
      : parseUrlWithDefaultHttps(url);
  } catch {
    return undefined;
  }
  return parsed && isHostOnDomain(parsed.hostname, "tiktok.com")
    ? parsed
    : undefined;
}

export function getTikTokVideoIdFromUrl(url: string): string | undefined {
  return parseTikTokUrl(url)?.pathname.match(/\/video\/(\d+)/i)?.[1];
}

export function getTikTokProfileHandleFromUrl(url: string): string | undefined {
  return parseTikTokUrl(url)?.pathname.match(/\/@([^/]+)/i)?.[1];
}

export function isTikTokVideoUrl(url: string): boolean {
  return getTikTokVideoIdFromUrl(url) != null;
}
