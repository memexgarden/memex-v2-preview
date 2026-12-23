import { Cause, Effect, Exit } from "effect";
import type { WorkerContext } from "../types";
import { attempt, attemptSync } from "../utils/attempt";
import {
  getCacheApi,
  getRetryAfterDelayMs,
  VIEWER_PROXY_CACHE_TTL_SECONDS,
  withCacheStatus,
  withViewerProxyCacheHeaders,
} from "../utils/viewer-proxy-cache";
import { getOriginQueue } from "../utils/origin-request-queue";
import { SharedRequest } from "../utils/shared-request";

interface Env {
  MEMEX_PUBLIC_ORIGIN?: string;
  PUBLIC_ORIGIN?: string;
  AUTH_ORIGIN: string;
  STORAGE_ORIGIN: string;
  REST_ORIGIN: string;
  REALTIME_ORIGIN: string;
  ALWAYS_ON_FUNCTIONS_ORIGIN: string;
  SERVERLESS_FUNCTIONS_ORIGIN: string;
  PUBLIC_HOST: string;
  IMAGE_BUCKET: string;
  VIEWER_PROXY_USER_AGENT?: string;
  APP_ORIGIN?: string;
  ALLOWED_PARENT_ORIGINS?: string;
  VIEWER_PROXY_CLEAR_SITE_DATA?: string;
}

interface HTMLRewriterElement {
  tagName: string;
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  append(content: string, options?: { html?: boolean }): void;
  prepend(content: string, options?: { html?: boolean }): void;
  remove(): void;
}

interface HTMLRewriterText {
  text: string;
  lastInTextNode: boolean;
  replace(content: string, options?: { html?: boolean }): void;
}

declare class HTMLRewriter {
  on(
    selector: string,
    handlers: {
      element?(element: HTMLRewriterElement): void;
      text?(text: HTMLRewriterText): void;
    },
  ): HTMLRewriter;
  transform(response: Response): Response;
}

export const VIEWER_PROXY_PATH = "/api/proxy";
const VIEWER_CONTENT_BRIDGE_CONFIG_GLOBAL = "__memexViewerContentBridgeConfig";
const VIEWER_CONTENT_RUNTIME_PATH = "/viewer-content-runtime.js";
const VIEWER_SOURCE_URL_META_NAME = "memex-source-url";
const VIEWER_PROXY_REQUEST_TIMEOUT_MS = 20_000;
const VIEWER_PROXY_MAX_REDIRECTS = 5;
const VIEWER_PROXY_MAX_HTML_BYTES = 10 * 1024 * 1024;
const VIEWER_PROXY_MAX_CSS_BYTES = 10 * 1024 * 1024;
const VIEWER_PROXY_MAX_ASSET_BYTES = 75 * 1024 * 1024;
const VIEWER_PROXY_DEFAULT_USER_AGENT =
  "MemexViewerProxy/1.0 (+https://memex.garden)";

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "0.0.0.0",
  "127.0.0.1",
  "::1",
  "[::1]",
  "10.0.2.2",
  "host.docker.internal",
  "metadata.google.internal",
  "kubernetes.default.svc",
  "kubernetes.default.svc.cluster.local",
]);

const REQUEST_HEADER_ALLOWLIST = ["accept", "accept-language", "range"];

// Proxied responses share the app's URL origin. The sandbox gives them an opaque
// origin in every context, including a top-level navigation to the proxy URL.
// allow-same-origin must never be added here.
const VIEWER_PROXY_SANDBOX_CSP = "sandbox allow-scripts allow-popups";
const WORKER_FETCH_DESTINATIONS = new Set([
  "serviceworker",
  "sharedworker",
  "worker",
]);

const RESPONSE_HEADER_BLOCKLIST = new Set([
  "content-security-policy",
  "content-security-policy-report-only",
  "cross-origin-embedder-policy",
  "cross-origin-opener-policy",
  "cross-origin-resource-policy",
  "clear-site-data",
  "nel",
  "permissions-policy",
  "report-to",
  "reporting-endpoints",
  "service-worker-allowed",
  "set-cookie",
  "set-cookie2",
  "strict-transport-security",
  "x-frame-options",
]);

const URL_ATTRIBUTES_BY_TAG: Record<string, string[]> = {
  a: ["href"],
  area: ["href"],
  audio: ["src"],
  embed: ["src"],
  form: ["action"],
  iframe: ["src"],
  img: ["src", "longdesc"],
  input: ["src", "formaction"],
  link: ["href"],
  object: ["data"],
  script: ["src"],
  source: ["src"],
  track: ["src"],
  video: ["src", "poster"],
};

const SRCSET_ATTRIBUTES_BY_TAG: Record<string, string[]> = {
  img: ["srcset"],
  source: ["srcset"],
};

const STYLE_URL_PATTERN = /url\(\s*(['"]?)([^'")]+)\1\s*\)/gi;
const STYLE_IMPORT_PATTERN =
  /@import\s+(?:url\(\s*)?(?:(['"])([^'")]+)\1|([^'"\s)]+))\s*\)?/gi;

type ViewerProxyResponseKind = "html" | "css" | "asset";

type CloudflareFetchInit = RequestInit & {
  cf?: {
    scrapeShield?: boolean;
    cacheEverything?: boolean;
    cacheTtlByStatus?: Record<string, number>;
  };
};

const pendingUpstreamFetches = new Map<
  string,
  SharedRequest<Response, unknown>
>();
const originRetryAfterUntilMs = new Map<string, number>();

class ViewerProxyFetchError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ViewerProxyFetchError";
  }
}

const json = (
  body: unknown,
  status = 200,
  headers = new Headers(),
): Response => {
  const nextHeaders = new Headers(headers);
  nextHeaders.set("content-type", "application/json; charset=utf-8");
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: nextHeaders,
  });
};

const parseCsv = (value?: string): string[] =>
  (value ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);

const getViewerProxyUserAgent = (env: Env): string =>
  env.VIEWER_PROXY_USER_AGENT?.trim() || VIEWER_PROXY_DEFAULT_USER_AGENT;

const normalizeOrigin = (origin: string): string => origin.replace(/\/$/, "");

const getAllowedParentOrigins = (env: Env): Set<string> => {
  const origins = new Set([
    "https://memex.garden",
    "https://www.memex.garden",
    "http://localhost:3002",
    "http://127.0.0.1:3002",
  ]);

  origins.add(getAppOrigin(env));
  const publicOrigin = env.MEMEX_PUBLIC_ORIGIN || env.PUBLIC_ORIGIN;
  if (publicOrigin) origins.add(normalizeOrigin(publicOrigin));
  for (const origin of parseCsv(env.ALLOWED_PARENT_ORIGINS)) {
    origins.add(normalizeOrigin(origin));
  }

  return origins;
};

const addCorsHeaders = (
  headers: Headers,
  request: Request,
  env: Env,
): Headers => {
  const origin = request.headers.get("origin");
  // 'null' is the sandboxed proxied page loading its own subresources.
  if (
    !origin ||
    (origin !== "null" &&
      !getAllowedParentOrigins(env).has(normalizeOrigin(origin)))
  ) {
    return headers;
  }

  headers.set("access-control-allow-origin", origin);
  headers.set("access-control-allow-credentials", "false");
  headers.append("vary", "Origin");
  return headers;
};

const handleOptions = (request: Request, env: Env): Response => {
  const requestedMethod =
    request.headers.get("access-control-request-method") ?? "GET";
  const requestedHeaders =
    request.headers.get("access-control-request-headers") ?? "";
  const headers = addCorsHeaders(new Headers(), request, env);
  headers.set("access-control-allow-methods", "GET, HEAD, OPTIONS");
  headers.set("access-control-allow-headers", requestedHeaders);
  headers.set("access-control-max-age", "86400");
  headers.set("allow", "GET, HEAD, OPTIONS");

  if (!["GET", "HEAD"].includes(requestedMethod.toUpperCase())) {
    return new Response(null, { status: 405, headers });
  }

  return new Response(null, { status: 204, headers });
};

const isWorkerScriptRequest = (request: Request): boolean =>
  request.headers.has("service-worker") ||
  WORKER_FETCH_DESTINATIONS.has(
    request.headers.get("sec-fetch-dest")?.toLowerCase() ?? "",
  );

const isServiceWorkerScriptRequest = (request: Request): boolean =>
  request.headers.has("service-worker") ||
  request.headers.get("sec-fetch-dest")?.toLowerCase() === "serviceworker";

const isLikelyIpv4Address = (hostname: string): boolean =>
  /^(\d{1,3}\.){3}\d{1,3}$/.test(hostname);

const isLikelyIpv6Address = (hostname: string): boolean =>
  hostname.replace(/^\[|\]$/g, "").includes(":");

const isPrivateIpv4Address = (hostname: string): boolean => {
  const parts = hostname.split(".").map((part) => Number.parseInt(part, 10));
  if (parts.length !== 4 || parts.some((part) => Number.isNaN(part))) {
    return false;
  }

  const [a, b] = parts;
  return (
    a === 10 ||
    a === 127 ||
    a === 0 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  );
};

const isPrivateIpv6Address = (hostname: string): boolean => {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return (
    normalized === "::1" ||
    normalized.startsWith("fe80:") ||
    normalized.startsWith("fc") ||
    normalized.startsWith("fd")
  );
};

const getBlockedRuntimeHostnames = (env: Env): Set<string> => {
  const hostnames = new Set(BLOCKED_HOSTNAMES);
  for (const value of [
    env.PUBLIC_HOST,
    env.AUTH_ORIGIN,
    env.STORAGE_ORIGIN,
    env.REST_ORIGIN,
    env.REALTIME_ORIGIN,
    env.ALWAYS_ON_FUNCTIONS_ORIGIN,
    env.SERVERLESS_FUNCTIONS_ORIGIN,
  ]) {
    if (!value?.trim()) {
      continue;
    }
    try {
      hostnames.add(new URL(value).hostname.toLowerCase());
    } catch {
      hostnames.add(value.toLowerCase());
    }
  }
  return hostnames;
};

const isBlockedViewerProxyUrl = (url: URL, env: Env): boolean => {
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return true;
  }

  const hostname = url.hostname.toLowerCase().trim();
  if (!hostname || getBlockedRuntimeHostnames(env).has(hostname)) {
    return true;
  }
  if (hostname.endsWith(".local")) {
    return true;
  }
  if (isLikelyIpv4Address(hostname) && isPrivateIpv4Address(hostname)) {
    return true;
  }
  if (isLikelyIpv6Address(hostname) && isPrivateIpv6Address(hostname)) {
    return true;
  }

  return false;
};

function resolveAndValidateViewerProxyUrl(
  rawUrl: string,
  env: Env,
  baseUrl?: string,
): URL {
  const normalized = rawUrl.trim();
  if (!normalized) {
    throw new Error('Missing "url" query parameter');
  }

  let parsed: URL;
  try {
    parsed = baseUrl ? new URL(normalized, baseUrl) : new URL(normalized);
  } catch {
    throw new Error("Invalid viewer proxy URL");
  }

  if (isBlockedViewerProxyUrl(parsed, env)) {
    throw new Error("Blocked viewer proxy URL");
  }

  return parsed;
}

const buildForwardedHeaders = (
  request: Request,
  targetUrl: URL,
  env: Env,
): Headers => {
  const headers = new Headers();

  for (const headerName of REQUEST_HEADER_ALLOWLIST) {
    const value = request.headers.get(headerName);
    if (value) {
      headers.set(headerName, value);
    }
  }

  if (!headers.has("accept")) {
    headers.set(
      "accept",
      "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    );
  }
  if (!headers.has("accept-language")) {
    headers.set("accept-language", "en-US,en;q=0.9");
  }
  headers.set("referer", `${targetUrl.origin}/`);
  headers.set("user-agent", getViewerProxyUserAgent(env));
  headers.set("api-user-agent", getViewerProxyUserAgent(env));

  return headers;
};

const isCacheableViewerProxyRequest = (request: Request): boolean =>
  request.method === "GET" && !request.headers.has("range");

const buildUpstreamCacheKey = (params: {
  request: Request;
  targetUrl: URL;
  env: Env;
}): Request => {
  const forwardedHeaders = buildForwardedHeaders(
    params.request,
    params.targetUrl,
    params.env,
  );
  const cacheUrl = new URL("/__viewer-proxy-cache", params.request.url);
  cacheUrl.searchParams.set("url", params.targetUrl.toString());
  cacheUrl.searchParams.set("accept", forwardedHeaders.get("accept") ?? "");
  cacheUrl.searchParams.set(
    "accept-language",
    forwardedHeaders.get("accept-language") ?? "",
  );

  return new Request(cacheUrl.toString(), { method: "GET" });
};

type UpstreamParams = {
  request: Request;
  targetUrl: URL;
  env: Env;
  context?: WorkerContext;
};

const fetchTarget = ({ request, targetUrl, env }: UpstreamParams) =>
  attempt((signal) => {
    const fetchInit: CloudflareFetchInit = {
      method: request.method,
      headers: buildForwardedHeaders(request, targetUrl, env),
      redirect: "manual",
      signal,
      cf: {
        scrapeShield: false,
        cacheEverything: true,
        cacheTtlByStatus: {
          "200-299": VIEWER_PROXY_CACHE_TTL_SECONDS,
          "300-399": 30,
          "404": 60,
          "429": 0,
          "500-599": 0,
        },
      },
    };
    return fetch(targetUrl.toString(), fetchInit);
  });

const getCacheableUpstreamResponse = Effect.fnUntraced(function* (
  params: UpstreamParams,
) {
  const { request, targetUrl, env } = params;
  const { origin } = targetUrl;
  const shouldUseCache = isCacheableViewerProxyRequest(request);
  const cache = shouldUseCache ? getCacheApi() : null;
  const cacheKey = shouldUseCache
    ? yield* attemptSync(() =>
        buildUpstreamCacheKey({ request, targetUrl, env }),
      )
    : null;

  if (cache && cacheKey) {
    const cached = yield* attempt(() => cache.match(cacheKey));
    if (cached) {
      return yield* attemptSync(() => withCacheStatus(cached, "hit"));
    }
  }

  const pendingKey = shouldUseCache
    ? [
        request.method,
        targetUrl.toString(),
        request.headers.get("accept") ?? "",
        request.headers.get("accept-language") ?? "",
      ].join("\n")
    : null;
  const pendingFetch = pendingKey
    ? pendingUpstreamFetches.get(pendingKey)
    : undefined;
  if (pendingFetch && !pendingFetch.isAbandoned) {
    const shared = yield* pendingFetch.join;
    return yield* attemptSync(() => shared.clone());
  }

  const fetchWithCooldown = Effect.gen(function* () {
    const retryAfterUntil = originRetryAfterUntilMs.get(origin) ?? 0;
    if (retryAfterUntil > Date.now()) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((retryAfterUntil - Date.now()) / 1000),
      );
      return yield* Effect.fail(
        new ViewerProxyFetchError(
          429,
          `Viewer proxy upstream rate-limited; retry after ${retryAfterSeconds} seconds`,
        ),
      );
    }

    const response = yield* fetchTarget(params);
    if (response.status === 429) {
      const retryAfterDelayMs = getRetryAfterDelayMs(response);
      if (retryAfterDelayMs != null) {
        originRetryAfterUntilMs.set(origin, Date.now() + retryAfterDelayMs);
      }
      if (cache && cacheKey) {
        const cached = yield* attempt(() => cache.match(cacheKey));
        if (cached) {
          return yield* attemptSync(() =>
            withCacheStatus(cached, "hit-after-429"),
          );
        }
      }
    }

    if (cache && cacheKey && response.status >= 200 && response.status < 300) {
      return yield* attempt(async () => {
        const cacheable = withViewerProxyCacheHeaders(response.clone());
        await cache.put(cacheKey, cacheable.clone());
        return cacheable;
      });
    }

    return response;
  });

  const upstreamFetch = yield* SharedRequest.start(
    getOriginQueue(origin)
      .run(fetchWithCooldown)
      .pipe(
        Effect.timeoutOrElse({
          duration: VIEWER_PROXY_REQUEST_TIMEOUT_MS,
          orElse: () =>
            Effect.fail(
              new ViewerProxyFetchError(
                504,
                "Timed out fetching viewer proxy URL",
              ),
            ),
        }),
      ),
  );
  if (pendingKey) {
    pendingUpstreamFetches.set(pendingKey, upstreamFetch);
  }
  // The Worker must stay alive after its own client leaves. Other clients can
  // share this fetch, and it must give its place in the queue back.
  const forgotten = upstreamFetch.settled.then(() => {
    if (
      pendingKey &&
      pendingUpstreamFetches.get(pendingKey) === upstreamFetch
    ) {
      pendingUpstreamFetches.delete(pendingKey);
    }
  });
  params.context?.waitUntil(forgotten);

  const response = yield* upstreamFetch.join;
  return yield* attemptSync(() => response.clone());
});

const fetchUpstream = Effect.fnUntraced(function* (params: {
  request: Request;
  env: Env;
  context?: WorkerContext;
  initialUrl: URL;
}) {
  const { request, env, context } = params;
  let currentUrl = params.initialUrl;

  for (
    let redirectCount = 0;
    redirectCount <= VIEWER_PROXY_MAX_REDIRECTS;
    redirectCount += 1
  ) {
    const response = yield* getCacheableUpstreamResponse({
      request,
      targetUrl: currentUrl,
      env,
      context,
    }).pipe(
      Effect.mapError((error) =>
        error instanceof ViewerProxyFetchError
          ? error
          : new ViewerProxyFetchError(502, "Failed to fetch viewer proxy URL"),
      ),
    );

    if (response.status < 300 || response.status >= 400) {
      return { response, finalUrl: currentUrl };
    }

    const location = response.headers.get("location");
    if (!location) {
      return { response, finalUrl: currentUrl };
    }

    const baseUrl = currentUrl.toString();
    currentUrl = yield* attemptSync(() =>
      resolveAndValidateViewerProxyUrl(location, env, baseUrl),
    );
    if (
      isDocumentNavigationRequest(request) &&
      !isSameSiteViewerUrl(currentUrl, params.initialUrl)
    ) {
      return yield* Effect.fail(
        new ViewerProxyFetchError(
          502,
          "Viewer proxy blocked a cross-site redirect",
        ),
      );
    }
  }

  return yield* Effect.fail(
    new ViewerProxyFetchError(508, "Too many viewer proxy redirects"),
  );
});

/** The Worker answers with a promise, so the Effect runs here. */
const runForClient = async <A, E>(
  work: Effect.Effect<A, E>,
  signal: AbortSignal,
): Promise<A> => {
  const exit = await Effect.runPromiseExit(work, { signal });
  if (Exit.isSuccess(exit)) return exit.value;
  if (signal.aborted && Cause.hasInterruptsOnly(exit.cause)) {
    throw new ViewerProxyFetchError(499, "Viewer proxy client left");
  }
  throw Cause.squash(exit.cause);
};

/**
 * A document load (the viewer's page or a frame inside it) runs with the
 * page's authority, so it may only follow redirects within the same site.
 * Browsers omit Sec-Fetch-Mode on insecure origins; treat that as a document.
 */
const isDocumentNavigationRequest = (request: Request): boolean => {
  const mode = request.headers.get("sec-fetch-mode");
  return mode == null || mode === "navigate";
};

// The viewer proxy requires equal hostnames after normalization.
const normalizeSiteHostname = (hostname: string): string =>
  hostname
    .toLowerCase()
    .replace(/\.$/, "")
    .replace(/^www\./, "");

const isSameSiteViewerUrl = (url: URL, siteUrl: URL): boolean =>
  normalizeSiteHostname(url.hostname) ===
  normalizeSiteHostname(siteUrl.hostname);

const isHtmlResponse = (response: Response): boolean => {
  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
  return (
    contentType.includes("text/html") ||
    contentType.includes("application/xhtml+xml")
  );
};

const isCssResponse = (response: Response): boolean => {
  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
  return contentType.includes("text/css");
};

const getContentLength = (response: Response): number | null => {
  const value = response.headers.get("content-length");
  if (!value) {
    return null;
  }
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : null;
};

const getResponseSizeLimit = (kind: ViewerProxyResponseKind): number => {
  if (kind === "html") {
    return VIEWER_PROXY_MAX_HTML_BYTES;
  }
  if (kind === "css") {
    return VIEWER_PROXY_MAX_CSS_BYTES;
  }
  return VIEWER_PROXY_MAX_ASSET_BYTES;
};

const getResponseKind = (response: Response): ViewerProxyResponseKind => {
  if (isHtmlResponse(response)) {
    return "html";
  }
  if (isCssResponse(response)) {
    return "css";
  }
  return "asset";
};

const assertResponseSizeAllowed = (
  response: Response,
  kind: ViewerProxyResponseKind,
): void => {
  const contentLength = getContentLength(response);
  if (contentLength == null) {
    return;
  }
  const maxBytes = getResponseSizeLimit(kind);
  if (contentLength > maxBytes) {
    throw new ViewerProxyFetchError(
      413,
      `Viewer proxy response is too large (${contentLength} bytes)`,
    );
  }
};

const copyResponseHeaders = (
  response: Response,
  transformBody: boolean,
): Headers => {
  const headers = new Headers();

  for (const [name, value] of response.headers) {
    const normalizedName = name.toLowerCase();
    if (RESPONSE_HEADER_BLOCKLIST.has(normalizedName)) {
      continue;
    }
    if (
      transformBody &&
      (normalizedName === "content-length" ||
        normalizedName === "content-encoding" ||
        normalizedName === "content-range")
    ) {
      continue;
    }
    headers.set(name, value);
  }

  headers.set("content-security-policy", VIEWER_PROXY_SANDBOX_CSP);
  headers.set("x-content-type-options", "nosniff");
  return headers;
};

const isRewritableUrl = (value: string): boolean => {
  const normalized = value.trim().toLowerCase();
  return (
    normalized.length > 0 &&
    !normalized.startsWith("#") &&
    !normalized.startsWith("about:") &&
    !normalized.startsWith("blob:") &&
    !normalized.startsWith("data:") &&
    !normalized.startsWith("javascript:") &&
    !normalized.startsWith("mailto:") &&
    !normalized.startsWith("tel:")
  );
};

const decodeHtmlAttributeEntities = (value: string): string =>
  value
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#(\d+);/g, (_match, codePoint: string) => {
      const parsed = Number.parseInt(codePoint, 10);
      return Number.isFinite(parsed) && parsed >= 0 && parsed <= 0x10ffff
        ? String.fromCodePoint(parsed)
        : _match;
    })
    .replace(/&#x([0-9a-f]+);/gi, (_match, codePoint: string) => {
      const parsed = Number.parseInt(codePoint, 16);
      return Number.isFinite(parsed) && parsed >= 0 && parsed <= 0x10ffff
        ? String.fromCodePoint(parsed)
        : _match;
    });

const buildProxyUrl = (params: {
  requestUrl: URL;
  targetUrl: string;
  baseUrl: string;
  env: Env;
  decodeHtmlEntities?: boolean;
}): string => {
  const targetUrl = params.decodeHtmlEntities
    ? decodeHtmlAttributeEntities(params.targetUrl)
    : params.targetUrl;

  if (!isRewritableUrl(targetUrl)) {
    return params.targetUrl;
  }

  let resolvedTarget: URL;
  try {
    resolvedTarget = resolveAndValidateViewerProxyUrl(
      targetUrl,
      params.env,
      params.baseUrl,
    );
  } catch {
    return params.targetUrl;
  }

  const proxyUrl = new URL(VIEWER_PROXY_PATH, params.requestUrl.origin);
  proxyUrl.searchParams.set("url", resolvedTarget.toString());

  const frameId =
    params.requestUrl.searchParams.get("frameId") ??
    params.requestUrl.searchParams.get("bridgeId");
  const parentOrigin = params.requestUrl.searchParams.get("parentOrigin");
  if (frameId) {
    proxyUrl.searchParams.set("frameId", frameId);
  }
  if (parentOrigin) {
    proxyUrl.searchParams.set("parentOrigin", parentOrigin);
  }

  return proxyUrl.toString();
};

const rewriteStyleUrls = (params: {
  value: string;
  requestUrl: URL;
  baseUrl: string;
  env: Env;
}): string =>
  params.value
    .replace(STYLE_URL_PATTERN, (match, quote: string, rawUrl: string) => {
      const rewrittenUrl = buildProxyUrl({
        requestUrl: params.requestUrl,
        targetUrl: rawUrl,
        baseUrl: params.baseUrl,
        env: params.env,
      });
      return rewrittenUrl === rawUrl
        ? match
        : `url(${quote}${rewrittenUrl}${quote})`;
    })
    .replace(
      STYLE_IMPORT_PATTERN,
      (
        match,
        quote: string | undefined,
        quotedUrl: string | undefined,
        unquotedUrl: string | undefined,
      ) => {
        const rawUrl = quotedUrl ?? unquotedUrl;
        if (!rawUrl) {
          return match;
        }
        const rewrittenUrl = buildProxyUrl({
          requestUrl: params.requestUrl,
          targetUrl: rawUrl,
          baseUrl: params.baseUrl,
          env: params.env,
        });
        if (rewrittenUrl === rawUrl) {
          return match;
        }
        return quote
          ? `@import ${quote}${rewrittenUrl}${quote}`
          : `@import url(${rewrittenUrl})`;
      },
    );

const rewriteSrcset = (params: {
  value: string;
  requestUrl: URL;
  baseUrl: string;
  env: Env;
}): string =>
  params.value
    .split(",")
    .map((candidate) => {
      const trimmed = candidate.trim();
      if (!trimmed || trimmed.toLowerCase().startsWith("data:")) {
        return candidate;
      }

      const [rawUrl, ...descriptor] = trimmed.split(/\s+/);
      const rewrittenUrl = buildProxyUrl({
        requestUrl: params.requestUrl,
        targetUrl: rawUrl,
        baseUrl: params.baseUrl,
        env: params.env,
      });
      return [rewrittenUrl, ...descriptor].join(" ");
    })
    .join(", ");

const escapeScriptJson = (value: unknown): string =>
  JSON.stringify(value).replace(/</g, "\\u003c");

const escapeHtmlAttribute = (value: string): string =>
  value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

const getAppOrigin = (env: Env): string =>
  normalizeOrigin(
    (env.PUBLIC_HOST === "*" && env.APP_ORIGIN?.trim()) ||
      env.MEMEX_PUBLIC_ORIGIN?.trim() ||
      env.PUBLIC_ORIGIN?.trim() ||
      env.APP_ORIGIN?.trim() ||
      "https://memex.garden",
  );

const getViewerContentRuntimeOrigin = (params: {
  env: Env;
  trustedParentOrigin: string | null;
}): string => params.trustedParentOrigin ?? getAppOrigin(params.env);

const buildViewerContentRuntimeInjection = (params: {
  frameId: string;
  parentOrigin: string | null;
  sourceUrl: string;
  env: Env;
}): string => {
  const runtimeUrl = new URL(
    VIEWER_CONTENT_RUNTIME_PATH,
    `${getViewerContentRuntimeOrigin({
      env: params.env,
      trustedParentOrigin: params.parentOrigin,
    })}/`,
  ).toString();
  const configJson = escapeScriptJson({
    frameId: params.frameId,
    parentOrigin: params.parentOrigin,
    sourceUrl: params.sourceUrl,
  });
  return [
    `<meta name="${VIEWER_SOURCE_URL_META_NAME}" content="${escapeHtmlAttribute(params.sourceUrl)}">`,
    `<script data-memex-viewer-content-config="">window.${VIEWER_CONTENT_BRIDGE_CONFIG_GLOBAL}=${configJson};</script>`,
    `<script data-memex-viewer-content-runtime="" src="${escapeHtmlAttribute(runtimeUrl)}" async></script>`,
  ].join("");
};

class UrlAttributeRewriter {
  constructor(
    private readonly params: {
      requestUrl: URL;
      baseUrl: string;
      env: Env;
    },
  ) {}

  element(element: HTMLRewriterElement): void {
    const tagName = element.tagName.toLowerCase();
    if (
      tagName === "meta" &&
      (element.getAttribute("http-equiv")?.toLowerCase().trim() ===
        "content-security-policy" ||
        element.getAttribute("name")?.toLowerCase().trim() ===
          VIEWER_SOURCE_URL_META_NAME)
    ) {
      element.remove();
      return;
    }

    if (tagName === "form") {
      element.setAttribute("method", "get");
    }

    const urlAttributes = URL_ATTRIBUTES_BY_TAG[tagName] ?? [];
    for (const attributeName of urlAttributes) {
      const value = element.getAttribute(attributeName);
      if (!value) {
        continue;
      }
      element.setAttribute(
        attributeName,
        buildProxyUrl({
          ...this.params,
          targetUrl: value,
          decodeHtmlEntities: true,
        }),
      );
    }

    const srcsetAttributes = SRCSET_ATTRIBUTES_BY_TAG[tagName] ?? [];
    for (const attributeName of srcsetAttributes) {
      const value = element.getAttribute(attributeName);
      if (!value) {
        continue;
      }
      element.setAttribute(
        attributeName,
        rewriteSrcset({
          ...this.params,
          value,
        }),
      );
    }

    const style = element.getAttribute("style");
    if (style) {
      element.setAttribute(
        "style",
        rewriteStyleUrls({
          ...this.params,
          value: style,
        }),
      );
    }
  }
}

class StyleTextRewriter {
  private buffer = "";

  constructor(
    private readonly params: {
      requestUrl: URL;
      baseUrl: string;
      env: Env;
    },
  ) {}

  text(text: HTMLRewriterText): void {
    this.buffer += text.text;
    if (!text.lastInTextNode) {
      text.replace("");
      return;
    }

    text.replace(
      rewriteStyleUrls({
        ...this.params,
        value: this.buffer,
      }),
    );
    this.buffer = "";
  }
}

class BridgeInjector {
  private injected = false;

  constructor(private readonly script: string) {}

  element(element: HTMLRewriterElement): void {
    if (this.injected) {
      return;
    }
    this.injected = true;
    element.append(this.script, { html: true });
  }
}

const getTrustedParentOrigin = (requestUrl: URL, env: Env): string | null => {
  const parentOrigin = requestUrl.searchParams.get("parentOrigin")?.trim();
  if (!parentOrigin) {
    return null;
  }

  try {
    const normalized = normalizeOrigin(new URL(parentOrigin).origin);
    return getAllowedParentOrigins(env).has(normalized) ? normalized : null;
  } catch {
    return null;
  }
};

const transformHtmlResponse = (params: {
  response: Response;
  requestUrl: URL;
  finalUrl: URL;
  env: Env;
}): Response => {
  const baseParams = {
    requestUrl: params.requestUrl,
    baseUrl: params.finalUrl.toString(),
    env: params.env,
  };
  const bridgeScript = buildViewerContentRuntimeInjection({
    frameId:
      params.requestUrl.searchParams.get("frameId") ??
      params.requestUrl.searchParams.get("bridgeId") ??
      "",
    parentOrigin: getTrustedParentOrigin(params.requestUrl, params.env),
    sourceUrl: params.finalUrl.toString(),
    env: params.env,
  });
  const bridgeInjector = new BridgeInjector(bridgeScript);

  return new HTMLRewriter()
    .on("*", new UrlAttributeRewriter(baseParams))
    .on("style", new StyleTextRewriter(baseParams))
    .on("head", bridgeInjector)
    .on("body", bridgeInjector)
    .transform(params.response);
};

const transformCssResponse = async (params: {
  response: Response;
  requestUrl: URL;
  finalUrl: URL;
  env: Env;
  headers: Headers;
}): Promise<Response> => {
  const css = await params.response.text();
  const maxBytes = getResponseSizeLimit("css");
  if (new TextEncoder().encode(css).byteLength > maxBytes) {
    throw new ViewerProxyFetchError(
      413,
      `Viewer proxy response is too large for CSS transform`,
    );
  }

  return new Response(
    rewriteStyleUrls({
      value: css,
      requestUrl: params.requestUrl,
      baseUrl: params.finalUrl.toString(),
      env: params.env,
    }),
    {
      status: params.response.status,
      statusText: params.response.statusText,
      headers: params.headers,
    },
  );
};

export async function handleViewerProxyRequest(
  request: Request,
  env: Env,
  context?: WorkerContext,
): Promise<Response> {
  const requestUrl = new URL(request.url);
  const corsHeaders = addCorsHeaders(new Headers(), request, env);

  if (request.method === "OPTIONS") {
    return handleOptions(request, env);
  }

  if (requestUrl.pathname === "/__health") {
    return json(
      {
        ok: true,
        host: requestUrl.hostname,
        mode: "viewer-proxy",
      },
      200,
      corsHeaders,
    );
  }

  if (requestUrl.pathname !== VIEWER_PROXY_PATH) {
    return json({ error: "Not found" }, 404, corsHeaders);
  }

  if (request.method !== "GET" && request.method !== "HEAD") {
    const headers = new Headers(corsHeaders);
    headers.set("allow", "GET, HEAD, OPTIONS");
    return json({ error: "Method not allowed" }, 405, headers);
  }

  if (isWorkerScriptRequest(request)) {
    const headers = new Headers(corsHeaders);
    // A worker that an old proxied page registered asks for its own script
    // here on each update check, and that request bypasses the worker.
    // Off by default because clearing storage signs the user out.
    if (
      env.VIEWER_PROXY_CLEAR_SITE_DATA === "true" &&
      isServiceWorkerScriptRequest(request)
    ) {
      headers.set("clear-site-data", '"storage"');
    }
    return json(
      { error: "Viewer proxy does not serve worker scripts" },
      403,
      headers,
    );
  }

  let sourceUrl: URL;
  try {
    sourceUrl = resolveAndValidateViewerProxyUrl(
      requestUrl.searchParams.get("url") ?? "",
      env,
    );
  } catch (error) {
    return json(
      {
        error:
          error instanceof Error ? error.message : "Invalid viewer proxy URL",
      },
      400,
      corsHeaders,
    );
  }

  let response: Response;
  let finalUrl: URL;
  try {
    const result = await runForClient(
      fetchUpstream({ request, env, context, initialUrl: sourceUrl }),
      request.signal,
    );
    response = result.response;
    finalUrl = result.finalUrl;
    assertResponseSizeAllowed(response, getResponseKind(response));
  } catch (error) {
    if (error instanceof ViewerProxyFetchError) {
      return json({ error: error.message }, error.status, corsHeaders);
    }
    return json({ error: "Viewer proxy request failed" }, 502, corsHeaders);
  }

  const responseKind = getResponseKind(response);
  const transformHtml = request.method === "GET" && responseKind === "html";
  const transformCss = request.method === "GET" && responseKind === "css";
  const transformBody = transformHtml || transformCss;
  const headers = addCorsHeaders(
    copyResponseHeaders(response, transformBody),
    request,
    env,
  );
  headers.set("x-memex-viewer-proxy-source-url", finalUrl.toString());

  if (!transformBody) {
    return new Response(request.method === "HEAD" ? null : response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  }

  if (transformCss) {
    try {
      return await transformCssResponse({
        response,
        requestUrl,
        finalUrl,
        env,
        headers,
      });
    } catch (error) {
      if (error instanceof ViewerProxyFetchError) {
        return json({ error: error.message }, error.status, corsHeaders);
      }
      return json(
        { error: "Viewer proxy CSS transform failed" },
        502,
        corsHeaders,
      );
    }
  }

  const transformedResponse = transformHtmlResponse({
    response: new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    }),
    requestUrl,
    finalUrl,
    env,
  });

  return transformedResponse;
}
