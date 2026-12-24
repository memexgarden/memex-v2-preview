import { usesDashboardAskShell } from "@app/common/features/self-hosting/utils/app-shell";
import { renderMemexRuntimeConfigScript } from "@app/common/features/self-hosting/utils/runtime-config";
import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { Effect } from "effect";
import { attempt, attemptSync } from "../../core/utils/attempt";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import type { SelfHostedServerConfig } from "./config";

const RESERVED_PATH_PREFIXES = [
  "/api/",
  "/media/",
  "/healthz",
  "/readyz",
  "/version",
  "/.well-known/",
];

const URL_SEGMENT_SPA_PREFIXES = ["/read/", "/summarize/", "/transcribe/"];

const CONTENT_TYPES: Record<string, string> = {
  ".avif": "image/avif",
  ".css": "text/css; charset=utf-8",
  ".gif": "image/gif",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".mp3": "audio/mpeg",
  ".mp4": "video/mp4",
  ".ogg": "audio/ogg",
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
  ".webm": "video/webm",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".xml": "application/xml; charset=utf-8",
};

function runtimeConfigScript(config: SelfHostedServerConfig): string {
  return renderMemexRuntimeConfigScript(config.discovery);
}

// Memex itself, ChatGPT's app host and the Obsidian plugin (desktop, iOS,
// Android) may frame Memex pages. Kept equal to the hosted app shell's list.
const FRAME_ANCESTORS_POLICY =
  "frame-ancestors 'self' https://chatgpt.com https://*.chatgpt.com https://chat.openai.com https://*.oaiusercontent.com app://obsidian.md capacitor://localhost http://localhost";

function addSecurityHeaders(
  response: ServerResponse,
  request: IncomingMessage,
): void {
  response.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Content-Security-Policy", FRAME_ANCESTORS_POLICY);
  const url = new URL(request.url ?? "/", "http://memex.local");
  // Browsers without frame-ancestors get X-Frame-Options instead.
  if (
    url.searchParams.get("mcpApp") === "1" ||
    request.headers["sec-fetch-dest"] === "iframe"
  ) {
    response.removeHeader("X-Frame-Options");
  } else {
    response.setHeader("X-Frame-Options", "SAMEORIGIN");
  }
}

function normalizePublicAssetAlias(pathname: string): string {
  if (pathname === "/files" || pathname.startsWith("/files/")) {
    return `/public${pathname}`;
  }
  if (pathname === "/images" || pathname.startsWith("/images/")) {
    return `/public/files${pathname}`;
  }
  return pathname;
}

function resolveStaticPath(webRoot: string, pathname: string): string | null {
  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  const normalizedPath = normalizePublicAssetAlias(decodedPath);
  const candidate = path.resolve(webRoot, `.${normalizedPath}`);
  const normalizedRoot = path.resolve(webRoot);
  return candidate === normalizedRoot ||
    candidate.startsWith(`${normalizedRoot}${path.sep}`)
    ? candidate
    : null;
}

function shouldUseSpaFallback(
  request: IncomingMessage,
  pathname: string,
): boolean {
  if (
    RESERVED_PATH_PREFIXES.some(
      (prefix) =>
        pathname === prefix.replace(/\/$/, "") || pathname.startsWith(prefix),
    )
  ) {
    return false;
  }
  if (!(request.headers.accept?.includes("text/html") ?? false)) {
    return false;
  }
  if (URL_SEGMENT_SPA_PREFIXES.some((prefix) => pathname.startsWith(prefix))) {
    return true;
  }
  return !path.extname(pathname);
}

function isRegularFile(filePath: string): Effect.Effect<boolean> {
  return attempt(() => stat(filePath)).pipe(
    Effect.map((metadata) => metadata.isFile()),
    Effect.catch(() => Effect.succeed(false)),
  );
}

// A folder path serves the folder's page, as on the hosted app
// (`/mobile-content-script-bridge`, `/_app-entry/`, `/mobile-saved-page/`,
// `/mobile-sidebar/`).
function resolveDirectoryIndex(
  directoryPath: string,
): Effect.Effect<string | null> {
  return Effect.gen(function* () {
    const isDirectory = yield* attempt(() => stat(directoryPath)).pipe(
      Effect.map((metadata) => metadata.isDirectory()),
      Effect.catch(() => Effect.succeed(false)),
    );
    if (!isDirectory) return null;
    const indexPath = path.join(directoryPath, "index.html");
    return (yield* isRegularFile(indexPath)) ? indexPath : null;
  });
}

// A file that cannot be read closes the response too, so only the error of the
// stream tells if the client left.
function isClientDisconnect(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    error.code === "ERR_STREAM_PREMATURE_CLOSE"
  );
}

function sendFile(params: {
  request: IncomingMessage;
  response: ServerResponse;
  filePath: string;
  cacheControl: string;
}): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const metadata = yield* attempt(() => stat(params.filePath));
    params.response.statusCode = 200;
    params.response.setHeader(
      "Content-Type",
      CONTENT_TYPES[path.extname(params.filePath).toLowerCase()] ??
        "application/octet-stream",
    );
    params.response.setHeader("Content-Length", metadata.size);
    params.response.setHeader("Last-Modified", metadata.mtime.toUTCString());
    params.response.setHeader("Cache-Control", params.cacheControl);
    addSecurityHeaders(params.response, params.request);

    if (params.request.method === "HEAD") {
      params.response.end();
      return;
    }
    if (params.response.destroyed) return;
    yield* attempt(() =>
      pipeline(createReadStream(params.filePath), params.response),
    ).pipe(Effect.catchIf(isClientDisconnect, () => Effect.void));
  });
}

type ScriptEntry = {
  scriptUrl: string;
  chunks?: Record<string, ScriptEntry>;
};

function withPublicOriginScripts(source: string, publicOrigin: string): string {
  const manifest = JSON.parse(source);
  const toPublicOriginUrl = (value: string): string => {
    const script = new URL(value, publicOrigin);
    const scriptUrl = new URL(publicOrigin);
    scriptUrl.pathname = script.pathname;
    scriptUrl.search = script.search;
    return scriptUrl.href;
  };
  // A stage's lazy chunks (the sidebar drawer's) move too.
  const toPublicOriginEntry = (entry: ScriptEntry): ScriptEntry => ({
    ...entry,
    scriptUrl: toPublicOriginUrl(entry.scriptUrl),
    ...(entry.chunks
      ? {
          chunks: Object.fromEntries(
            Object.entries(entry.chunks).map(([chunkId, chunk]) => [
              chunkId,
              toPublicOriginEntry(chunk),
            ]),
          ),
        }
      : {}),
  });
  // The sidebar runtime lists only its mobile stages; the
  // other runtimes have one top-level script.
  const stages =
    manifest.stages && typeof manifest.stages === "object"
      ? Object.fromEntries(
          Object.entries(manifest.stages as Record<string, ScriptEntry>).map(
            ([name, stage]) => [name, toPublicOriginEntry(stage)],
          ),
        )
      : undefined;
  return JSON.stringify({
    ...manifest,
    ...(typeof manifest.scriptUrl === "string"
      ? { scriptUrl: toPublicOriginUrl(manifest.scriptUrl) }
      : {}),
    ...(stages ? { stages } : {}),
  });
}

export function createSelfHostedStaticWebRuntime(
  config: SelfHostedServerConfig,
) {
  const serveFile = (params: {
    request: IncomingMessage;
    response: ServerResponse;
    url: URL;
  }): Effect.Effect<boolean, unknown> =>
    Effect.gen(function* () {
      if (params.request.method !== "GET" && params.request.method !== "HEAD") {
        return false;
      }

      if (params.url.pathname === "/runtime-config.js") {
        const body = runtimeConfigScript(config);
        params.response.writeHead(200, {
          "Cache-Control": "no-store, max-age=0",
          "Content-Type": "text/javascript; charset=utf-8",
          "Content-Length": Buffer.byteLength(body),
          "X-Content-Type-Options": "nosniff",
        });
        params.response.end(
          params.request.method === "HEAD" ? undefined : body,
        );
        return true;
      }

      if (!config.webRoot) return false;
      const requestedPath = resolveStaticPath(
        config.webRoot,
        params.url.pathname,
      );
      if (requestedPath && (yield* isRegularFile(requestedPath))) {
        // Release images share bundles. Older mobile clients require an
        // absolute script URL on the same origin as their manifest.
        if (
          /^\/(sidebar-runtime|save-url-runtime)\/manifest\.json$/.test(
            params.url.pathname,
          )
        ) {
          const source = yield* attempt(() => readFile(requestedPath, "utf8"));
          const body = yield* attemptSync(() =>
            withPublicOriginScripts(source, config.discovery.publicOrigin),
          );
          addSecurityHeaders(params.response, params.request);
          params.response.writeHead(200, {
            "Content-Type": CONTENT_TYPES[".json"],
            "Content-Length": Buffer.byteLength(body),
            "Cache-Control": "no-cache",
          });
          params.response.end(
            params.request.method === "HEAD" ? undefined : body,
          );
          return true;
        }
        // Sandboxed viewer pages load these with an opaque origin.
        if (params.url.pathname.startsWith("/public/files/")) {
          params.response.setHeader("Access-Control-Allow-Origin", "*");
        }
        yield* sendFile({
          request: params.request,
          response: params.response,
          filePath: requestedPath,
          cacheControl:
            params.url.pathname.startsWith("/assets/") ||
            params.url.pathname.startsWith("/sidebar-runtime/chunks/") ||
            /\.[a-f0-9]{8,}\./i.test(params.url.pathname)
              ? "public, max-age=31536000, immutable"
              : "public, max-age=300",
        });
        return true;
      }

      const directoryIndexPath = requestedPath
        ? yield* resolveDirectoryIndex(requestedPath)
        : null;
      if (directoryIndexPath) {
        yield* sendFile({
          request: params.request,
          response: params.response,
          filePath: directoryIndexPath,
          cacheControl: "no-store, max-age=0",
        });
        return true;
      }

      if (!shouldUseSpaFallback(params.request, params.url.pathname)) {
        return false;
      }
      const indexPath = path.resolve(
        config.webRoot,
        usesDashboardAskShell(params.url.pathname)
          ? "dashboard-ask.html"
          : "index.html",
      );
      if (!(yield* isRegularFile(indexPath))) return false;
      yield* sendFile({
        request: params.request,
        response: params.response,
        filePath: indexPath,
        cacheControl: "no-store, max-age=0",
      });
      return true;
    });

  return {
    serve: (params: Parameters<typeof serveFile>[0]): Promise<boolean> =>
      runBoundaryEffect(serveFile(params)),
  };
}
