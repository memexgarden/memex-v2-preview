function isRedditHostname(hostname: string): boolean {
  return hostname === "reddit.com" || hostname.endsWith(".reddit.com");
}

export function shouldResolveRedditShareUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      isRedditHostname(parsed.hostname.toLowerCase()) &&
      /^\/r\/[^/]+\/s\/[^/?#]+\/?$/i.test(parsed.pathname)
    );
  } catch {
    return false;
  }
}

export function isResolvedRedditPostUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      isRedditHostname(parsed.hostname.toLowerCase()) &&
      /^\/r\/[^/]+\/comments\/[^/?#]+(?:\/|$)/i.test(parsed.pathname)
    );
  } catch {
    return false;
  }
}

export function normalizeRedditShareRedirectLocation(
  location: string | null,
  baseUrl: string,
): string | undefined {
  const trimmedLocation = location?.trim();
  if (!trimmedLocation) {
    return undefined;
  }

  try {
    return new URL(trimmedLocation, baseUrl).toString();
  } catch {
    return undefined;
  }
}
