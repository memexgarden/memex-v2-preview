import {
  request as requestHttp,
  type ClientRequest,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type RequestOptions,
  type ServerResponse,
} from "node:http";
import { request as requestHttps } from "node:https";
import { Effect } from "effect";
import { withStoredAssetHeaders } from "./stored-asset-headers";

export type ProxyTarget = {
  origin: string;
  pathname: string;
  forwardedPath?: string;
  followRedirects?: boolean;
  preserveAuthGatewayHeaders?: boolean;
  storageGatewaySecret?: string;
  responseHeaders?: (statusCode: number) => Record<string, string>;
  storedAsset?: boolean;
  /**
   * What a client that leaves stops at the upstream: a whole read, or only the
   * answer (the default), so that a write without an answer yet still finishes.
   */
  disconnectStops?: "read" | "answer";
};

const HOP_BY_HOP_HEADERS = [
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
] as const;

/** A copied `keep-alive` would tell a client to keep a connection that closes. */
function withoutConnectionHeaders(
  headers: IncomingHttpHeaders,
): IncomingHttpHeaders {
  const kept = { ...headers };
  const named = (headers.connection ?? "")
    .split(",")
    .map((token) => token.trim().toLowerCase())
    .filter(Boolean);
  for (const name of [...HOP_BY_HOP_HEADERS, ...named]) {
    delete kept[name];
  }
  return kept;
}

function forwardedValue(
  headers: IncomingHttpHeaders,
  memexName: string,
  standardName: string,
  fallback: string,
): string {
  const value = headers[memexName] ?? headers[standardName];
  return (Array.isArray(value) ? value[0] : value) || fallback;
}

export function publicRequestDetails(
  request: IncomingMessage,
  url: URL,
  forwardedPathOverride?: string,
) {
  return {
    host: forwardedValue(
      request.headers,
      "x-memex-forwarded-host",
      "x-forwarded-host",
      request.headers.host ?? url.host,
    ),
    path:
      forwardedPathOverride ??
      forwardedValue(
        request.headers,
        "x-memex-forwarded-path",
        "x-forwarded-path",
        url.pathname,
      ),
    proto: forwardedValue(
      request.headers,
      "x-memex-forwarded-proto",
      "x-forwarded-proto",
      url.protocol.replace(":", ""),
    ),
  };
}

export function copyProxyHeaders(
  request: IncomingMessage,
  incomingUrl: URL,
  upstreamUrl: URL,
  options: {
    preserveUpgrade?: boolean;
    preserveAuthGatewayHeaders?: boolean;
    storageGatewaySecret?: string;
    forwardedPath?: string;
  } = {},
): IncomingHttpHeaders {
  const headers = options.preserveUpgrade
    ? { ...request.headers }
    : withoutConnectionHeaders(request.headers);

  // Strip incoming storage gateway and geo headers. Keep incoming Auth
  // gateway headers only when the target sets preserveAuthGatewayHeaders.
  delete headers["x-memex-storage-gateway-secret"];
  delete headers["x-memex-client-country"];
  delete headers["x-memex-client-continent"];
  if (!options.preserveAuthGatewayHeaders) {
    delete headers["x-memex-auth-client-ip"];
    delete headers["x-memex-auth-gateway-secret"];
  }
  if (options.storageGatewaySecret) {
    headers["x-memex-storage-gateway-secret"] = options.storageGatewaySecret;
  }

  const forwarded = publicRequestDetails(
    request,
    incomingUrl,
    options.forwardedPath,
  );
  headers.host = upstreamUrl.host;
  headers["x-forwarded-host"] = forwarded.host;
  headers["x-forwarded-path"] = forwarded.path;
  headers["x-forwarded-proto"] = forwarded.proto;
  headers["x-memex-forwarded-host"] = forwarded.host;
  headers["x-memex-forwarded-path"] = forwarded.path;
  headers["x-memex-forwarded-proto"] = forwarded.proto;
  return headers;
}

export function requestUpstream(target: URL, options: RequestOptions) {
  return target.protocol === "https:"
    ? requestHttps(target, options)
    : requestHttp(target, options);
}

/** Ends when the client leaves before its whole answer is written. */
function waitForClientToLeave(response: ServerResponse): Effect.Effect<void> {
  return Effect.callback((resume) => {
    const onClose = () => {
      if (!response.writableFinished) resume(Effect.void);
    };
    if (response.destroyed) {
      onClose();
      return;
    }
    // A request with a complete body emits no "aborted" event.
    response.once("close", onClose);
    return Effect.sync(() => response.off("close", onClose));
  });
}

export function proxyHttpRequest(params: {
  request: IncomingMessage;
  response: ServerResponse;
  incomingUrl: URL;
  target: ProxyTarget;
}): Effect.Effect<void, unknown> {
  const { request, response, incomingUrl, target } = params;
  const { disconnectStops = "answer" } = target;

  // A redirect goes back to the caller, so an interruption also stops the next hop.
  const sendOnce = (upstreamUrl: URL): Effect.Effect<string | void, unknown> =>
    Effect.callback((resume) => {
      const reject = (error: unknown) => resume(Effect.fail(error));
      let upstreamRequest: ClientRequest;
      try {
        upstreamRequest = requestUpstream(upstreamUrl, {
          method: request.method,
          headers: copyProxyHeaders(request, incomingUrl, upstreamUrl, {
            preserveAuthGatewayHeaders: target.preserveAuthGatewayHeaders,
            storageGatewaySecret: target.storageGatewaySecret,
            forwardedPath: target.forwardedPath,
          }),
        });
      } catch (error) {
        reject(error);
        return;
      }
      let answered = false;
      upstreamRequest.once("response", (upstreamResponse) => {
        answered = true;
        if (response.destroyed) {
          upstreamRequest.destroy();
          return;
        }
        const location = upstreamResponse.headers.location;
        if (
          target.followRedirects &&
          location &&
          (upstreamResponse.statusCode ?? 0) >= 300 &&
          (upstreamResponse.statusCode ?? 0) < 400
        ) {
          upstreamResponse.resume();
          resume(Effect.succeed(location));
          return;
        }
        const statusCode = upstreamResponse.statusCode ?? 502;
        const headers = withoutConnectionHeaders(upstreamResponse.headers);
        response.writeHead(statusCode, {
          ...(target.storedAsset &&
          (request.method === "GET" || request.method === "HEAD")
            ? withStoredAssetHeaders(headers)
            : headers),
          ...target.responseHeaders?.(statusCode),
        });
        if (request.method === "HEAD") {
          upstreamResponse.resume();
          response.end();
          resume(Effect.void);
          return;
        }
        // Node holds the headers until the first part, which an event stream
        // can send much later.
        response.flushHeaders();
        upstreamResponse.pipe(response);
        upstreamResponse.once("end", () => resume(Effect.void));
        upstreamResponse.once("error", reject);
      });
      upstreamRequest.once("error", reject);
      request.once("aborted", () => upstreamRequest.destroy());
      if (request.method === "GET" || request.method === "HEAD") {
        upstreamRequest.end();
      } else {
        request.pipe(upstreamRequest);
      }
      return Effect.sync(() => {
        // The upstream finishes a write that has no answer yet.
        if (answered || disconnectStops !== "answer") {
          upstreamRequest.destroy();
        }
      });
    });

  const proxied = Effect.gen(function* () {
    let upstreamUrl = new URL(target.origin);
    upstreamUrl.pathname = target.pathname;
    upstreamUrl.search = incomingUrl.search;
    for (let redirectCount = 0; ; redirectCount += 1) {
      const location = yield* sendOnce(upstreamUrl);
      if (!location) return;
      if (redirectCount >= 5) {
        return yield* Effect.fail(
          new Error("Public gateway redirect limit exceeded"),
        );
      }
      upstreamUrl = yield* Effect.try({
        try: () => new URL(location, upstreamUrl),
        catch: (error) => error,
      });
    }
  });
  return Effect.raceFirst(proxied, waitForClientToLeave(response));
}
