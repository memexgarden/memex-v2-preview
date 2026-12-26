import { Effect } from "effect";
import {
  MEMEX_DISCOVERY_SCHEMA_VERSION,
  memexInstanceDiscoverySchema,
  type MemexInstanceDiscovery,
} from "./contracts";
import { resolveMemexPublicEndpoints } from "@app/common/features/core/utils/public-endpoints";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";

const DISCOVERY_TIMEOUT_MS = 15_000;

export const discoverMemexInstance = (publicOrigin: string) =>
  runBoundaryEffect(discoverMemexInstanceEffect(publicOrigin));

export function discoverMemexInstanceEffect(
  publicOrigin: string,
): Effect.Effect<MemexInstanceDiscovery, unknown> {
  return Effect.gen(function* () {
    const { endpoints, url } = yield* attempt(() =>
      resolveDiscoveryUrl(publicOrigin),
    );
    const body = yield* readDiscovery(url).pipe(
      Effect.timeoutOrElse({
        duration: DISCOVERY_TIMEOUT_MS,
        orElse: () =>
          Effect.fail(
            new Error(
              `${url.host} did not answer within ${DISCOVERY_TIMEOUT_MS / 1000} seconds`,
            ),
          ),
      }),
    );
    return yield* attempt(() =>
      checkDiscovery(body, url, endpoints.publicOrigin),
    );
  });
}

const attempt = <A>(run: () => A): Effect.Effect<A, unknown> =>
  Effect.try({ try: run, catch: (error) => error });

function resolveDiscoveryUrl(publicOrigin: string) {
  const endpoints = resolveMemexPublicEndpoints(publicOrigin);
  const url = new URL(endpoints.discoveryUrl);
  url.searchParams.set("schemaVersion", String(MEMEX_DISCOVERY_SCHEMA_VERSION));
  if (
    url.protocol !== "https:" &&
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
  ) {
    throw new Error("Self-hosted instances must use HTTPS");
  }
  return { endpoints, url };
}

function readDiscovery(url: URL): Effect.Effect<unknown, unknown> {
  const explain = (error: unknown) => explainRequestFailure(url.host, error);
  return Effect.gen(function* () {
    // The own signal of an attempt ends with the headers, before the body.
    const signal = yield* Effect.abortSignal;
    const response = yield* Effect.tryPromise({
      try: () =>
        fetch(url.href, {
          headers: { Accept: "application/json" },
          cache: "no-store",
          redirect: "error",
          signal,
        }),
      catch: explain,
    });
    if (!response.ok) {
      return yield* Effect.fail(
        new Error(`Instance discovery failed with HTTP ${response.status}`),
      );
    }
    return yield* Effect.tryPromise({
      try: (): Promise<unknown> => response.json(),
      catch: explain,
    });
  }).pipe(Effect.scoped);
}

function explainRequestFailure(host: string, error: unknown): unknown {
  const message = error instanceof Error ? error.message.toLowerCase() : "";
  return error instanceof TypeError ||
    message.includes("failed to fetch") ||
    message.includes("load failed") ||
    message.includes("networkerror") ||
    message.includes("network request failed")
    ? new Error(
        `Could not reach ${host}. Check the server address and your internet connection, then try again.`,
      )
    : error;
}

function checkDiscovery(
  body: unknown,
  url: URL,
  publicOrigin: string,
): MemexInstanceDiscovery {
  const discovery = memexInstanceDiscoverySchema.parse(body);
  if (discovery.publicOrigin !== publicOrigin) {
    throw new Error(
      `Instance advertises ${discovery.publicOrigin}, not ${publicOrigin}`,
    );
  }
  const realtime = new URL(discovery.realtimeUrl);
  if (
    discovery.permissionOrigins.some(
      (pattern) => pattern !== `${url.origin}/*`,
    ) ||
    new URL(discovery.compatibilityUrl).origin !== url.origin ||
    realtime.host !== url.host ||
    realtime.protocol !== (url.protocol === "https:" ? "wss:" : "ws:")
  ) {
    throw new Error(
      "The instance must serve all Memex endpoints on its public origin",
    );
  }
  return discovery;
}
