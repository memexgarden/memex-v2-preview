import type {
  IncomingHttpHeaders,
  IncomingMessage,
  ServerResponse,
} from "node:http";
import {
  RequestCancelledError,
  runBoundaryEffect,
} from "../../core/utils/boundary-effect";
import {
  VIEWER_PROXY_PATH,
  getAllowedParentOrigins,
  normalizeOrigin,
  rewriteStyleUrls,
  transformHtml,
} from "./viewer-proxy-rewrite";
import {
  ViewerProxyError,
  parseViewerProxyUrl,
  type ViewerProxyConfig,
} from "./viewer-proxy-targets";
import {
  decodeTransformedBody,
  fetchUpstream,
  getRequestHeader,
  getResponseKind,
  getResponseSizeLimit,
} from "./viewer-proxy-upstream";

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
  "connection",
  "content-security-policy",
  "content-security-policy-report-only",
  "cross-origin-embedder-policy",
  "cross-origin-opener-policy",
  "cross-origin-resource-policy",
  "clear-site-data",
  "keep-alive",
  "nel",
  "permissions-policy",
  "proxy-authenticate",
  "proxy-authorization",
  "report-to",
  "reporting-endpoints",
  "service-worker-allowed",
  "set-cookie",
  "set-cookie2",
  "strict-transport-security",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "x-frame-options",
]);

function isServiceWorkerScriptRequest(request: IncomingMessage): boolean {
  return (
    getRequestHeader(request, "service-worker") != null ||
    getRequestHeader(request, "sec-fetch-dest")?.toLowerCase() ===
      "serviceworker"
  );
}

function isWorkerScriptRequest(request: IncomingMessage): boolean {
  return (
    getRequestHeader(request, "service-worker") != null ||
    WORKER_FETCH_DESTINATIONS.has(
      getRequestHeader(request, "sec-fetch-dest")?.toLowerCase() ?? "",
    )
  );
}

export async function fetchViewerProxyResource(params: {
  request: IncomingMessage;
  rawUrl: string;
  publicOrigin: string;
}) {
  const config = { discovery: { publicOrigin: params.publicOrigin } };
  const { response, finalUrl } = await runBoundaryEffect(
    fetchUpstream({
      request: params.request,
      method: "GET",
      config,
      initialUrl: parseViewerProxyUrl({ rawUrl: params.rawUrl, config }),
    }),
  );
  const headers = new Headers();
  for (const [name, value] of Object.entries(response.headers)) {
    if (value != null) headers.set(name, String(value));
  }
  return {
    status: response.statusCode,
    headers,
    body: decodeTransformedBody(response),
    finalUrl: finalUrl.toString(),
  };
}

function copyResponseHeaders(
  upstreamHeaders: IncomingHttpHeaders,
  transformBody: boolean,
): Record<string, string | string[]> {
  const headers: Record<string, string | string[]> = {};
  for (const [name, value] of Object.entries(upstreamHeaders)) {
    if (value == null || RESPONSE_HEADER_BLOCKLIST.has(name.toLowerCase())) {
      continue;
    }
    if (
      transformBody &&
      ["content-length", "content-encoding", "content-range"].includes(
        name.toLowerCase(),
      )
    ) {
      continue;
    }
    headers[name] = value;
  }
  headers["content-security-policy"] = VIEWER_PROXY_SANDBOX_CSP;
  headers["x-content-type-options"] = "nosniff";
  return headers;
}

function addCorsHeaders(
  headers: Record<string, string | string[]>,
  request: IncomingMessage,
  config: ViewerProxyConfig,
): void {
  const origin = getRequestHeader(request, "origin");
  // 'null' is the sandboxed proxied page loading its own subresources.
  if (
    !origin ||
    (origin !== "null" &&
      !getAllowedParentOrigins(config).has(normalizeOrigin(origin)))
  ) {
    return;
  }
  headers["access-control-allow-origin"] = origin;
  headers["access-control-allow-credentials"] = "false";
  headers.vary = headers.vary ? `${String(headers.vary)}, Origin` : "Origin";
}

function writeJsonError(params: {
  request: IncomingMessage;
  response: ServerResponse;
  config: ViewerProxyConfig;
  statusCode: number;
  message: string;
  extraHeaders?: Record<string, string>;
}): void {
  const headers: Record<string, string | string[]> = {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    ...params.extraHeaders,
  };
  addCorsHeaders(headers, params.request, params.config);
  params.response.writeHead(params.statusCode, headers);
  params.response.end(`${JSON.stringify({ error: params.message })}\n`);
}

export function createViewerProxyRuntime(config: ViewerProxyConfig) {
  return {
    async handle(params: {
      request: IncomingMessage;
      response: ServerResponse;
      url: URL;
    }): Promise<boolean> {
      if (params.url.pathname !== VIEWER_PROXY_PATH) return false;

      if (params.request.method !== "GET" && params.request.method !== "HEAD") {
        writeJsonError({
          ...params,
          config,
          statusCode: 405,
          message: "Method not allowed",
          extraHeaders: { allow: "GET, HEAD" },
        });
        return true;
      }

      if (isWorkerScriptRequest(params.request)) {
        writeJsonError({
          ...params,
          config,
          statusCode: 403,
          message: "Viewer proxy does not serve worker scripts",
          // A worker that an old proxied page registered asks for its
          // own script here on each update check, and that request
          // bypasses the worker. Off by default because clearing
          // storage signs the user out.
          ...(config.viewerProxyClearSiteData &&
          isServiceWorkerScriptRequest(params.request)
            ? {
                extraHeaders: {
                  "clear-site-data": '"storage"',
                },
              }
            : {}),
        });
        return true;
      }

      let sourceUrl: URL;
      try {
        sourceUrl = parseViewerProxyUrl({
          rawUrl: params.url.searchParams.get("url") ?? "",
          config,
        });
      } catch (error) {
        writeJsonError({
          ...params,
          config,
          statusCode:
            error instanceof ViewerProxyError ? error.statusCode : 400,
          message:
            error instanceof Error ? error.message : "Invalid viewer proxy URL",
        });
        return true;
      }

      const disconnected = new AbortController();
      const onResponseClose = () => {
        if (!params.response.writableFinished) disconnected.abort();
      };
      params.response.once("close", onResponseClose);
      // The client can leave while the server loads this runtime.
      if (params.response.destroyed) onResponseClose();
      try {
        const method = params.request.method as "GET" | "HEAD";
        const result = await runBoundaryEffect(
          fetchUpstream({
            request: params.request,
            method,
            config,
            initialUrl: sourceUrl,
          }),
          { signal: disconnected.signal },
        );
        const kind = getResponseKind(result.response.headers);
        const transformBody = method === "GET" && kind !== "asset";
        const headers = copyResponseHeaders(
          result.response.headers,
          transformBody,
        );
        headers["x-memex-viewer-proxy-source-url"] = result.finalUrl.toString();
        addCorsHeaders(headers, params.request, config);

        let body: Buffer | undefined;
        if (method === "GET") {
          if (!transformBody) {
            body = result.response.body;
          } else {
            const decodedBody = decodeTransformedBody(result.response);
            const transformed =
              kind === "css"
                ? rewriteStyleUrls({
                    value: decodedBody.toString("utf8"),
                    requestUrl: params.url,
                    baseUrl: result.finalUrl.toString(),
                    config,
                  })
                : transformHtml({
                    html: decodedBody.toString("utf8"),
                    requestUrl: params.url,
                    finalUrl: result.finalUrl,
                    config,
                  });
            body = Buffer.from(transformed);
            if (body.byteLength > getResponseSizeLimit(kind)) {
              throw new ViewerProxyError(
                413,
                "Viewer proxy transformed response is too large",
              );
            }
          }
        }

        if (result.response.statusMessage) {
          params.response.writeHead(
            result.response.statusCode,
            result.response.statusMessage,
            headers,
          );
        } else {
          params.response.writeHead(result.response.statusCode, headers);
        }
        params.response.end(body);
      } catch (error) {
        if (error instanceof RequestCancelledError) return true;
        writeJsonError({
          ...params,
          config,
          statusCode:
            error instanceof ViewerProxyError ? error.statusCode : 502,
          message:
            error instanceof Error
              ? error.message
              : "Viewer proxy request failed",
        });
      } finally {
        params.response.off("close", onResponseClose);
      }
      return true;
    },
  };
}
