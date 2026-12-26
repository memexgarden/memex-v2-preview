import { AsyncLocalStorage } from "node:async_hooks";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { Effect } from "effect";
import { attempt } from "../../../src/features/core/utils/attempt.ts";
import { runBoundaryEffect } from "../../../src/features/core/utils/boundary-effect.ts";
import {
  RequestBodyTooLargeError,
  toWebRequest,
  writeWebResponse,
} from "../../../src/features/core/utils/node-http.ts";
import { normalizeMemexPublicOrigin } from "../../../../common/src/features/core/utils/public-endpoints.ts";
import { createConsoleLogger } from "../../../src/features/core/live/create-console-logger.ts";
import { resolveApiRouting } from "../../../src/features/core/utils/api-routing.ts";
import {
  mapPublicGatewayApiPath,
  resolveFunctionTier,
  resolvePublicGatewayRoute,
} from "../../../../common/src/features/core/utils/instance/public-gateway-routes.ts";
import { setSafeOutboundTransport } from "../../../src/features/core/services/safe-outbound-request-service.ts";
import { nodePinnedOutboundTransport } from "../../../src/features/core/utils/safe-outbound-node-transport.ts";
import {
  CURRENT_FUNCTION_SYMBOL,
  getCurrentFunction,
} from "../../../src/features/core/utils/current-function.ts";
import { applyBackendNetworkDefaults } from "../../../launcher/network-defaults.mjs";
import { readProjectJwtConfig, verifyProjectRequest } from "./project-jwt.mjs";
import { createServerClose } from "./server-close.mjs";

const FETCH_ROUTED_SYMBOL = Symbol.for("memex.functions.fetchRouted");
const DIRECT_FETCH_SYMBOL = Symbol.for("memex.functions.directFetch");
// Functions share their code, so a stack does not say which one failed.
const currentFunction = (globalThis[CURRENT_FUNCTION_SYMBOL] ??=
  new AsyncLocalStorage());
const TIER_FORWARDED_HEADER = "x-memex-functions-tier-forwarded";
const RESUME_SAVES_FUNCTION = "resume-content-processing";
// A deploy starts this process while the old one still works and then drains.
const RESUME_AFTER_OVERLAP_MS = 150_000;

function readRequestedTier(argv = process.argv, env = process.env) {
  const tierFlagIndex = argv.indexOf("--tier");
  if (tierFlagIndex !== -1) {
    const value = argv[tierFlagIndex + 1]?.trim();
    if (!value) {
      throw new Error('--tier requires a value ("always-on" or "serverless")');
    }
    return value;
  }
  const inlineFlag = argv.find((arg) => arg.startsWith("--tier="));
  if (inlineFlag) {
    return inlineFlag.slice("--tier=".length).trim();
  }
  return env.MEMEX_FUNCTIONS_TIER?.trim() || "";
}

// Hosted staging places a single-tier manifest beside server.mjs (./manifest.json).
// Self-hosted staging places per-tier manifests at ./always-on/manifest.json and
// ./serverless/manifest.json alongside a combined ./manifest.json fallback.
export async function loadFunctionsManifest(
  requestedTier = "",
  baseUrl = import.meta.url,
) {
  if (requestedTier) {
    if (requestedTier !== "always-on" && requestedTier !== "serverless") {
      throw new Error(
        `Unsupported functions tier "${requestedTier}" (expected "always-on" or "serverless")`,
      );
    }
    try {
      const tierManifest = JSON.parse(
        await readFile(
          new URL(`./${requestedTier}/manifest.json`, baseUrl),
          "utf8",
        ),
      );
      if (tierManifest.tier !== requestedTier) {
        throw new Error(
          `Functions manifest tier mismatch: expected "${requestedTier}", got "${tierManifest.tier}"`,
        );
      }
      return tierManifest;
    } catch (error) {
      if (!(
        error &&
        typeof error === "object" &&
        "code" in error &&
        error.code === "ENOENT"
      )) {
        throw error;
      }
    }
  }

  const manifest = JSON.parse(
    await readFile(new URL("./manifest.json", baseUrl), "utf8"),
  );
  if (requestedTier && manifest.tier !== requestedTier) {
    throw new Error(
      `Functions manifest tier mismatch: expected "${requestedTier}", got "${manifest.tier}"`,
    );
  }
  return manifest;
}

// A Railway domain also accepts direct requests. Only forward a public alias
// if the real gateway maps it to this exact function and trailing path.
function publicFunctionPath(headers, pathname) {
  const forwarded =
    headers.get("x-memex-forwarded-path") ?? headers.get("x-forwarded-path");
  if (!forwarded || forwarded === pathname) return pathname;
  const route = resolvePublicGatewayRoute(forwarded);
  if (
    route.kind === "api" &&
    mapPublicGatewayApiPath(route.pathname) === pathname
  )
    return forwarded;
  if (
    route.kind === "media" &&
    "/api/v1/functions/public-image" + route.pathname === pathname
  )
    return forwarded;
  return pathname;
}

export function createFunctionsRuntime({
  env = process.env,
  baseUrl = import.meta.url,
} = {}) {
  // Function bundles share this process; their outbound requests connect only
  // to the addresses that were checked.
  setSafeOutboundTransport(nodePinnedOutboundTransport);

  const publicOrigin = new URL(
    normalizeMemexPublicOrigin(env.MEMEX_PUBLIC_ORIGIN ?? ""),
  );
  const projectJwt = (() => {
    try {
      const config = readProjectJwtConfig(env);
      return {
        verifyRequest: (request) => verifyProjectRequest(request, config),
      };
    } catch (error) {
      // Invalid JWT settings already fail protected requests before dispatch.
      return { error };
    }
  })();
  const handlers = new Map();
  const backgroundTasks = new Set();
  const maxBodyBytes = Number(
    env.MEMEX_MAX_REQUEST_BODY_BYTES ?? 100 * 1024 * 1024,
  );
  if (!Number.isSafeInteger(maxBodyBytes) || maxBodyBytes <= 0) {
    throw new Error("MEMEX_MAX_REQUEST_BODY_BYTES must be a positive integer");
  }

  // Deployed handlers register post-response jobs with waitUntil, including
  // indexing work that must finish when Railway drains this replica.
  globalThis.EdgeRuntime = {
    waitUntil(promise) {
      const task = Promise.resolve(promise);
      const name = getCurrentFunction();
      backgroundTasks.add(task);
      void task
        .catch((error) =>
          console.error(
            name
              ? `Background work of function ${name} failed`
              : "Background function failed",
            error,
          ),
        )
        .finally(() => backgroundTasks.delete(task));
    },
  };

  const routing = resolveApiRouting((name) => env[name]);
  let directFetch = globalThis[DIRECT_FETCH_SYMBOL];
  if (!globalThis[FETCH_ROUTED_SYMBOL]) {
    directFetch = globalThis.fetch;
    globalThis[DIRECT_FETCH_SYMBOL] = directFetch;
    globalThis.fetch = routing.clientFetch(directFetch, createConsoleLogger());
    globalThis[FETCH_ROUTED_SYMBOL] = true;
  }

  if (!env.MEMEX_REGION && env.RAILWAY_REPLICA_REGION) {
    env.MEMEX_REGION = env.RAILWAY_REPLICA_REGION;
  }

  function loadFunctionModule(slug) {
    if (!handlers.has(slug)) {
      const loadPromise = import(
        new URL(`./functions/${slug}/index.mjs`, baseUrl).href
      );
      loadPromise.catch(() => {
        if (handlers.get(slug) === loadPromise) {
          handlers.delete(slug);
        }
      });
      handlers.set(slug, loadPromise);
    }
    return handlers.get(slug);
  }

  function createTierHandler(manifest) {
    const functions = new Set(manifest.functions.map(({ slug }) => slug));

    // The API gateway sends every /api/v1/functions request to one functions entry
    // point. When both tier origins are configured, a slug that belongs to the
    // other tier is passed on to it once; the header stops a second hop.
    function otherTierEndpoint(slug, request) {
      if (!routing.alwaysOnFunctionsUrl || !routing.serverlessFunctionsUrl)
        return null;
      if (request.headers[TIER_FORWARDED_HEADER]) return null;
      if (resolveFunctionTier(slug) === manifest.tier) return null;
      return routing.resolveFunctionEndpoint(slug);
    }

    async function forwardToTier({ request, response, url, endpoint, slug }) {
      const disconnected = new AbortController();
      const onResponseClose = () => {
        if (!response.writableFinished) disconnected.abort();
      };
      response.once("close", onResponseClose);
      let sizeError;
      try {
        const forwarded = await toWebRequest({
          request,
          url: new URL(
            endpoint +
              url.pathname.slice("/api/v1/functions".length) +
              url.search,
          ),
          maxBodyBytes,
          signal: disconnected.signal,
          onStreamBodyLimit: (error) => {
            sizeError = error;
          },
        });
        for (const name of [
          "host",
          "connection",
          "keep-alive",
          "transfer-encoding",
          "upgrade",
          "expect",
          "content-length",
        ]) {
          forwarded.headers.delete(name);
        }
        // An identity response can be relayed with its headers unchanged.
        forwarded.headers.set("accept-encoding", "identity");
        forwarded.headers.set(TIER_FORWARDED_HEADER, String(manifest.tier));
        const upstream = await directFetch(forwarded);
        if (sizeError) throw sizeError;
        const headers = new Headers(upstream.headers);
        for (const name of ["connection", "keep-alive", "transfer-encoding"]) {
          headers.delete(name);
        }
        await writeWebResponse({
          requestMethod: request.method,
          source: new Response(upstream.body, {
            status: upstream.status,
            statusText: upstream.statusText,
            headers,
          }),
          target: response,
          signal: disconnected.signal,
        });
      } catch (error) {
        if (disconnected.signal.aborted) return;
        const oversize =
          error instanceof RequestBodyTooLargeError || !!sizeError;
        if (!oversize)
          console.error(
            `Forwarding function ${slug} to its tier failed`,
            error,
          );
        if (response.headersSent) {
          response.destroy();
        } else {
          response.writeHead(oversize ? 413 : 502, {
            "Content-Type": "application/json",
          });
          response.end(
            JSON.stringify({
              error: oversize
                ? "Request body too large"
                : "Function tier unavailable",
            }),
          );
        }
      } finally {
        response.off("close", onResponseClose);
      }
    }

    return async function handleFunctionsRequest(request, response) {
      if (!request.url?.startsWith("/")) {
        response.writeHead(400);
        response.end();
        return;
      }
      const url = new URL(publicOrigin.origin + request.url);
      if (
        (request.method === "GET" || request.method === "HEAD") &&
        url.pathname === "/ping"
      ) {
        response.writeHead(200, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        });
        response.end(
          JSON.stringify({
            tier: manifest.tier,
            functions: functions.size,
            snapshot: manifest.snapshot,
          }),
        );
        return;
      }

      const match = /^\/api\/v1\/functions\/([a-z0-9-]+)(?:\/|$)/.exec(
        url.pathname,
      );
      const slug = match?.[1];
      const endpoint =
        slug && !functions.has(slug) ? otherTierEndpoint(slug, request) : null;
      if (endpoint) {
        await forwardToTier({
          request,
          response,
          url,
          endpoint,
          slug,
        });
        return;
      }
      if (!functions.has(slug)) {
        response.writeHead(404, {
          "Content-Type": "application/json",
        });
        response.end(JSON.stringify({ error: "Function not found" }));
        return;
      }

      const disconnected = new AbortController();
      const onResponseClose = () => {
        if (!response.writableFinished) disconnected.abort();
      };
      response.once("close", onResponseClose);
      let sizeError;
      try {
        const { default: handler, handleProtectedRequest } =
          await loadFunctionModule(slug);
        if (handleProtectedRequest && "error" in projectJwt) {
          throw projectJwt.error;
        }
        // Match the request URL seen by the original handler behind the
        // /api/v1/functions gateway, including trailing paths and the full query.
        const publicPath = url.pathname;
        url.pathname = publicPath.slice("/api/v1/functions".length);
        const webRequest = await toWebRequest({
          request,
          url,
          maxBodyBytes,
          signal: disconnected.signal,
          onStreamBodyLimit: (error) => {
            sizeError = error;
          },
        });
        const forwardedPath = publicFunctionPath(
          webRequest.headers,
          publicPath,
        );
        for (const prefix of ["x-forwarded-", "x-memex-forwarded-"]) {
          webRequest.headers.set(prefix + "host", publicOrigin.host);
          webRequest.headers.set(
            prefix + "proto",
            publicOrigin.protocol.slice(0, -1),
          );
          webRequest.headers.set(prefix + "path", forwardedPath);
        }
        webRequest.headers.set("host", publicOrigin.host);
        webRequest.headers.delete("sb-api-key");
        const result = await currentFunction.run(slug, () =>
          handleProtectedRequest
            ? handleProtectedRequest(webRequest, projectJwt.verifyRequest)
            : handler(webRequest),
        );
        if (sizeError) throw sizeError;
        if (
          disconnected.signal.aborted ||
          response.destroyed ||
          response.writableEnded
        ) {
          await result?.body
            ?.cancel(disconnected.signal.reason)
            .catch(() => undefined);
          return;
        }
        await writeWebResponse({
          requestMethod: request.method,
          source: result,
          target: response,
          signal: disconnected.signal,
        });
      } catch (error) {
        if (disconnected.signal.aborted) return;
        const cancelled =
          error &&
          typeof error === "object" &&
          (("name" in error && error.name === "RequestCancelledError") ||
            ("httpStatus" in error && error.httpStatus === 499));
        if (cancelled) {
          if (
            !response.headersSent &&
            !response.destroyed &&
            !response.writableEnded
          ) {
            response.writeHead(499, { "Content-Type": "application/json" });
            response.end(JSON.stringify({ error: "Request cancelled" }));
          }
          return;
        }
        const oversize =
          error instanceof RequestBodyTooLargeError || !!sizeError;
        if (!oversize) console.error(`Function ${slug} failed`, error);
        if (response.headersSent) {
          response.destroy();
        } else {
          response.writeHead(oversize ? 413 : 500, {
            "Content-Type": "application/json",
          });
          response.end(
            JSON.stringify({
              error: oversize
                ? "Request body too large"
                : "Internal server error",
            }),
          );
        }
      } finally {
        response.off("close", onResponseClose);
      }
    };
  }

  // Continues saves that a stopped process left unfinished. Only the tier that
  // serves saves and indexing has the function.
  function resumeInterruptedSaves(manifest, { signal }) {
    if (!manifest.functions.some(({ slug }) => slug === RESUME_SAVES_FUNCTION))
      return;
    const start = async () => {
      const { default: handler } = await loadFunctionModule(
        RESUME_SAVES_FUNCTION,
      );
      const response = await handler(
        new Request(new URL(`/${RESUME_SAVES_FUNCTION}`, publicOrigin), {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-background-worker-token":
              env.BACKGROUND_WORKER_SERVICE_TOKEN ?? "",
          },
          body: "{}",
          signal,
        }),
      );
      const body = await response.text();
      if (!response.ok) {
        throw new Error(
          `Interrupted saves could not resume (status ${response.status}): ${body}`,
        );
      }
    };
    currentFunction.run(RESUME_SAVES_FUNCTION, () =>
      globalThis.EdgeRuntime.waitUntil(start()),
    );
  }

  async function waitForBackgroundTasks() {
    while (backgroundTasks.size) {
      await Promise.allSettled(backgroundTasks);
    }
  }

  return {
    createTierHandler,
    resumeInterruptedSaves,
    waitForBackgroundTasks,
    backgroundTasks,
    handlers,
  };
}

export function createFunctionsTierServer(manifest, handler) {
  const server = createServer(handler);
  // Advertise a longer idle window to private callers of persistent function servers.
  if (manifest.tier === "always-on" || manifest.tier === "self-hosted") {
    server.keepAliveTimeout = 60_000;
  }
  // Keep headersTimeout strictly above keepAliveTimeout to avoid keep-alive/header races,
  // while leaving response lifetimes uncapped for long-running SSE streams (e.g. stream-search).
  server.headersTimeout = Math.max(server.keepAliveTimeout + 5_000, 30_000);
  return server;
}

const isEntrypoint =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  applyBackendNetworkDefaults();
  const manifest = await loadFunctionsManifest(
    readRequestedTier(process.argv, process.env),
  );
  const runtime = createFunctionsRuntime({ env: process.env });
  const server = createFunctionsTierServer(
    manifest,
    runtime.createTierHandler(manifest),
  );
  const closeServer = createServerClose(server);

  const PROCESS_ERROR_HANDLERS_INSTALLED = Symbol.for(
    "memex.functions.processErrorHandlersInstalled",
  );
  if (!Reflect.get(process, PROCESS_ERROR_HANDLERS_INSTALLED)) {
    Object.defineProperty(process, PROCESS_ERROR_HANDLERS_INSTALLED, {
      value: true,
    });
    process.on("unhandledRejection", (reason) => {
      console.error(
        `[functions] unhandled promise rejection in ${getCurrentFunction() ?? "the server"}:`,
        reason,
      );
    });
    process.on("uncaughtExceptionMonitor", (error, origin) => {
      console.error(
        `[functions] uncaught exception monitor origin=${origin}:`,
        error,
      );
    });
  }

  const lifetime = new AbortController();
  const resumeSaves = () =>
    runtime.resumeInterruptedSaves(manifest, { signal: lifetime.signal });
  let overlapTimer;
  server.once("listening", () => {
    resumeSaves();
    overlapTimer = setTimeout(resumeSaves, RESUME_AFTER_OVERLAP_MS);
  });

  const stop = Effect.gen(function* () {
    clearTimeout(overlapTimer);
    lifetime.abort();
    yield* closeServer;
    yield* attempt(() => runtime.waitForBackgroundTasks());
    process.exit(0);
  });
  let stopping = false;
  function shutdown() {
    if (stopping) return;
    stopping = true;
    void runBoundaryEffect(stop);
  }
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
  const host = process.env.HOST?.trim() || "::";
  server.listen({
    port: Number(process.env.PORT || 8080),
    host,
    ...(host === "::" ? { ipv6Only: false } : {}),
  });
}
