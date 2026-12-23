export const VIEWER_PROXY_CACHE_TTL_SECONDS = 3600;
const VIEWER_PROXY_CACHE_STALE_SECONDS = 86400;

type CacheApi = {
  default: {
    match(request: Request): Promise<Response | undefined>;
    put(request: Request, response: Response): Promise<void>;
  };
};

export const getRetryAfterDelayMs = (response: Response): number | null => {
  const value = response.headers.get("retry-after")?.trim();
  if (!value) {
    return null;
  }

  const seconds = Number.parseInt(value, 10);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return seconds * 1000;
  }

  const dateMs = Date.parse(value);
  if (!Number.isFinite(dateMs)) {
    return null;
  }

  return Math.max(0, dateMs - Date.now());
};

export const getCacheApi = (): CacheApi["default"] | null => {
  const cacheApi = (globalThis as unknown as { caches?: CacheApi }).caches;
  return cacheApi?.default ?? null;
};

export const withViewerProxyCacheHeaders = (response: Response): Response => {
  const headers = new Headers(response.headers);
  headers.set(
    "cache-control",
    `public, max-age=${VIEWER_PROXY_CACHE_TTL_SECONDS}, stale-while-revalidate=${VIEWER_PROXY_CACHE_STALE_SECONDS}`,
  );
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
};

export const withCacheStatus = (cached: Response, status: string): Response => {
  const headers = new Headers(cached.headers);
  headers.set("x-memex-viewer-proxy-cache", status);
  return new Response(cached.body, {
    status: cached.status,
    statusText: cached.statusText,
    headers,
  });
};
