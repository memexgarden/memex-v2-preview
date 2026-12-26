import type { LookupAddress } from "node:dns";
import {
  request as requestHttp,
  type IncomingHttpHeaders,
  type IncomingMessage,
} from "node:http";
import { request as requestHttps } from "node:https";
import { isIP } from "node:net";
import { brotliDecompressSync, gunzipSync, inflateSync } from "node:zlib";
import { Effect, Semaphore } from "effect";
import {
  ViewerProxyError,
  isSameSiteViewerUrl,
  normalizeHostname,
  parseViewerProxyUrl,
  resolvePublicAddresses,
  type ViewerProxyOriginConfig,
} from "./viewer-proxy-targets";

const REQUEST_TIMEOUT_MS = 20_000;
const MAX_REDIRECTS = 5;
const MAX_HTML_BYTES = 10 * 1024 * 1024;
const MAX_CSS_BYTES = 10 * 1024 * 1024;
const MAX_ASSET_BYTES = 75 * 1024 * 1024;
const DEFAULT_USER_AGENT = "MemexViewerProxy/1.0 (+https://memex.garden)";
const DEFAULT_MAX_CONCURRENT_REQUESTS_PER_ORIGIN = 6;
const WIKIMEDIA_MAX_CONCURRENT_REQUESTS = 3;

const REQUEST_HEADER_ALLOWLIST = [
  "accept",
  "accept-language",
  "range",
] as const;

type ViewerProxyResponseKind = "html" | "css" | "asset";

type UpstreamResponse = {
  statusCode: number;
  statusMessage?: string;
  headers: IncomingHttpHeaders;
  body: Buffer;
};

const originPermits = new Map<string, Semaphore.Semaphore>();

function getOriginPermits(url: URL): Semaphore.Semaphore {
  const existing = originPermits.get(url.origin);
  if (existing) {
    return existing;
  }
  const hostname = normalizeHostname(url.hostname);
  const maxConcurrentRequests =
    hostname.endsWith("wikipedia.org") ||
    hostname.endsWith("wikimedia.org") ||
    hostname.endsWith("mediawiki.org")
      ? WIKIMEDIA_MAX_CONCURRENT_REQUESTS
      : DEFAULT_MAX_CONCURRENT_REQUESTS_PER_ORIGIN;
  const permits = Semaphore.makeUnsafe(maxConcurrentRequests);
  originPermits.set(url.origin, permits);
  return permits;
}

export function getRequestHeader(
  request: IncomingMessage,
  name: string,
): string | undefined {
  const value = request.headers[name];
  return Array.isArray(value) ? value[0] : value;
}

function buildForwardedHeaders(
  request: IncomingMessage,
  targetUrl: URL,
): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const name of REQUEST_HEADER_ALLOWLIST) {
    const value = getRequestHeader(request, name);
    if (value) {
      headers[name] = value;
    }
  }
  headers.accept ??=
    "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";
  headers["accept-language"] ??= "en-US,en;q=0.9";
  headers["accept-encoding"] = "identity";
  headers.referer = `${targetUrl.origin}/`;
  headers["user-agent"] = DEFAULT_USER_AGENT;
  headers["api-user-agent"] = DEFAULT_USER_AGENT;
  headers.host = targetUrl.host;
  return headers;
}

export function getResponseKind(
  headers: IncomingHttpHeaders,
): ViewerProxyResponseKind {
  const contentType = String(headers["content-type"] ?? "").toLowerCase();
  if (
    contentType.includes("text/html") ||
    contentType.includes("application/xhtml+xml")
  ) {
    return "html";
  }
  return contentType.includes("text/css") ? "css" : "asset";
}

export function getResponseSizeLimit(kind: ViewerProxyResponseKind): number {
  if (kind === "html") return MAX_HTML_BYTES;
  if (kind === "css") return MAX_CSS_BYTES;
  return MAX_ASSET_BYTES;
}

function requestUpstreamHop(params: {
  request: IncomingMessage;
  method: "GET" | "HEAD";
  targetUrl: URL;
  addresses: LookupAddress[];
}): Effect.Effect<UpstreamResponse, unknown> {
  return Effect.callback((resume) => {
    const resolve = (response: UpstreamResponse) =>
      resume(Effect.succeed(response));
    const reject = (error: unknown) => resume(Effect.fail(error));
    const address =
      params.addresses.find(({ family }) => family === 4) ??
      params.addresses[0];
    const transport =
      params.targetUrl.protocol === "https:" ? requestHttps : requestHttp;
    let timeout: ReturnType<typeof setTimeout>;
    const upstreamRequest = transport(
      {
        protocol: params.targetUrl.protocol,
        hostname: address.address,
        family: address.family,
        port: params.targetUrl.port || undefined,
        path: `${params.targetUrl.pathname}${params.targetUrl.search}`,
        method: params.method,
        headers: buildForwardedHeaders(params.request, params.targetUrl),
        agent: false,
        ...(params.targetUrl.protocol === "https:"
          ? {
              ...(isIP(normalizeHostname(params.targetUrl.hostname))
                ? {}
                : {
                    servername: normalizeHostname(params.targetUrl.hostname),
                  }),
              rejectUnauthorized: true,
            }
          : {}),
      },
      (upstreamResponse) => {
        const statusCode = upstreamResponse.statusCode ?? 502;
        if (statusCode >= 300 && statusCode < 400) {
          clearTimeout(timeout);
          // The body is not read, and it can be endless. The socket serves no other
          // request.
          upstreamResponse.destroy();
          resolve({
            statusCode,
            statusMessage: upstreamResponse.statusMessage,
            headers: upstreamResponse.headers,
            body: Buffer.alloc(0),
          });
          return;
        }

        const kind = getResponseKind(upstreamResponse.headers);
        const maxBytes = getResponseSizeLimit(kind);
        const contentLength = Number(
          upstreamResponse.headers["content-length"] ?? 0,
        );
        if (Number.isFinite(contentLength) && contentLength > maxBytes) {
          clearTimeout(timeout);
          upstreamResponse.destroy();
          reject(
            new ViewerProxyError(
              413,
              `Viewer proxy response is too large (${contentLength} bytes)`,
            ),
          );
          return;
        }

        const chunks: Buffer[] = [];
        let byteLength = 0;
        upstreamResponse.on("data", (chunk: Buffer | string) => {
          const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          byteLength += buffer.byteLength;
          if (byteLength > maxBytes) {
            upstreamResponse.destroy(
              new ViewerProxyError(413, "Viewer proxy response is too large"),
            );
            return;
          }
          chunks.push(buffer);
        });
        upstreamResponse.once("end", () => {
          clearTimeout(timeout);
          resolve({
            statusCode,
            statusMessage: upstreamResponse.statusMessage,
            headers: upstreamResponse.headers,
            body: Buffer.concat(chunks),
          });
        });
        upstreamResponse.once("error", (error) => {
          clearTimeout(timeout);
          reject(error);
        });
      },
    );

    timeout = setTimeout(() => {
      upstreamRequest.destroy(
        new ViewerProxyError(504, "Timed out fetching viewer proxy URL"),
      );
    }, REQUEST_TIMEOUT_MS);
    upstreamRequest.once("error", (error) => {
      clearTimeout(timeout);
      reject(
        error instanceof ViewerProxyError
          ? error
          : new ViewerProxyError(502, "Failed to fetch viewer proxy URL"),
      );
    });
    upstreamRequest.end();

    return Effect.sync(() => {
      clearTimeout(timeout);
      upstreamRequest.destroy();
    });
  });
}

/**
 * Interruption removes a queued request from its origin queue and closes an
 * active upstream request.
 */
export function fetchUpstream(params: {
  request: IncomingMessage;
  method: "GET" | "HEAD";
  config: ViewerProxyOriginConfig;
  initialUrl: URL;
}): Effect.Effect<{ response: UpstreamResponse; finalUrl: URL }, unknown> {
  return Effect.gen(function* () {
    let currentUrl = params.initialUrl;

    for (
      let redirectCount = 0;
      redirectCount <= MAX_REDIRECTS;
      redirectCount++
    ) {
      const targetUrl = currentUrl;
      const addresses = yield* Effect.tryPromise({
        try: () => resolvePublicAddresses(targetUrl),
        catch: (error) => error,
      });
      const response = yield* getOriginPermits(targetUrl).withPermit(
        requestUpstreamHop({
          request: params.request,
          method: params.method,
          targetUrl,
          addresses,
        }),
      );

      if (response.statusCode < 300 || response.statusCode >= 400) {
        return { response, finalUrl: targetUrl };
      }

      const location = response.headers.location;
      if (!location) {
        return { response, finalUrl: targetUrl };
      }
      currentUrl = yield* Effect.try({
        try: () =>
          parseViewerProxyUrl({
            rawUrl: location,
            config: params.config,
            baseUrl: targetUrl.toString(),
          }),
        catch: (error) => error,
      });
      if (
        isDocumentNavigationRequest(params.request) &&
        !isSameSiteViewerUrl(currentUrl, params.initialUrl)
      ) {
        return yield* Effect.fail(
          new ViewerProxyError(
            502,
            "Viewer proxy blocked a cross-site redirect",
          ),
        );
      }
    }

    return yield* Effect.fail(
      new ViewerProxyError(508, "Too many viewer proxy redirects"),
    );
  });
}

/**
 * A document load (the viewer's page or a frame inside it) runs with the
 * page's authority, so it may only follow redirects within the same site.
 * Browsers omit Sec-Fetch-Mode on insecure origins; treat that as a document.
 */
function isDocumentNavigationRequest(request: IncomingMessage): boolean {
  const mode = getRequestHeader(request, "sec-fetch-mode");
  return mode == null || mode === "navigate";
}

export function decodeTransformedBody(response: UpstreamResponse): Buffer {
  const contentEncoding = String(
    response.headers["content-encoding"] ?? "",
  ).toLowerCase();
  const maxOutputLength = getResponseSizeLimit(
    getResponseKind(response.headers),
  );
  if (!contentEncoding || contentEncoding === "identity") return response.body;

  try {
    if (contentEncoding === "gzip") {
      return gunzipSync(response.body, { maxOutputLength });
    }
    if (contentEncoding === "br") {
      return brotliDecompressSync(response.body, { maxOutputLength });
    }
    if (contentEncoding === "deflate") {
      return inflateSync(response.body, { maxOutputLength });
    }
  } catch {
    throw new ViewerProxyError(
      413,
      "Viewer proxy response is too large or could not be decoded",
    );
  }
  throw new ViewerProxyError(
    502,
    `Unsupported viewer proxy content encoding: ${contentEncoding}`,
  );
}
