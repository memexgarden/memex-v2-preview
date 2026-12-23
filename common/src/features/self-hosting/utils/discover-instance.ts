import { Cause, Effect, Exit, Result } from "effect";
import { combineSignals } from "@app/common/features/core/utils/combine-signals";
import {
  MEMEX_DISCOVERY_SCHEMA_VERSION,
  memexInstanceDiscoverySchema,
} from "./contracts";
import { resolveMemexPublicEndpoints } from "@app/common/features/core/utils/public-endpoints";

const DISCOVERY_TIMEOUT_MS = 15_000;

type DiscoveredMemexInstance = ReturnType<
  typeof memexInstanceDiscoverySchema.parse
>;

function isDiscoveryNetworkError(error: unknown): boolean {
  const message = error instanceof Error ? error.message.toLowerCase() : "";
  return (
    error instanceof TypeError ||
    message.includes("failed to fetch") ||
    message.includes("load failed") ||
    message.includes("networkerror") ||
    message.includes("network request failed")
  );
}

export function discoverMemexInstanceEffect(
  publicOrigin: string,
  options?: {
    signal?: AbortSignal;
    timeoutMs?: number;
  },
): Effect.Effect<DiscoveredMemexInstance, unknown> {
  return Effect.gen(function* () {
    const { endpoints, url } = yield* Effect.try({
      try: () => {
        const endpoints = resolveMemexPublicEndpoints(publicOrigin);
        const url = new URL(endpoints.discoveryUrl);
        url.searchParams.set(
          "schemaVersion",
          String(MEMEX_DISCOVERY_SCHEMA_VERSION),
        );
        return { endpoints, url };
      },
      catch: (error) => error,
    });
    if (
      url.protocol !== "https:" &&
      !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
    ) {
      return yield* Effect.fail(
        new Error("Self-hosted instances must use HTTPS"),
      );
    }

    const caller = options?.signal;
    if (caller?.aborted) {
      return yield* Effect.interrupt;
    }

    const timeoutMs = options?.timeoutMs ?? DISCOVERY_TIMEOUT_MS;
    const requestAbort = new AbortController();
    // Keep fetch and body parsing under one signal without AbortSignal.any (iOS 16.4).
    const fetchSignal = caller
      ? combineSignals(caller, requestAbort.signal)
      : requestAbort.signal;

    const fetchAndReadJson = Effect.gen(function* () {
      const response = yield* Effect.tryPromise({
        try: () =>
          fetch(url.href, {
            headers: { Accept: "application/json" },
            cache: "no-store",
            redirect: "error",
            signal: fetchSignal,
          }),
        catch: (error) => error,
      });
      if (!response.ok) {
        return yield* Effect.fail(
          new Error(`Instance discovery failed with HTTP ${response.status}`),
        );
      }
      return yield* Effect.tryPromise({
        try: () => response.json(),
        catch: (error) => error,
      });
    }).pipe(
      Effect.catch((error) => {
        if (caller?.aborted) {
          return Effect.interrupt;
        }
        if (isDiscoveryNetworkError(error)) {
          return Effect.fail(
            new Error(
              `Could not reach ${url.host}. Check the server address and your internet connection, then try again.`,
            ),
          );
        }
        return Effect.fail(error);
      }),
      // Abort the request controller on every exit so pending body reads cancel
      // and combineSignals drops its listener from the caller signal.
      Effect.ensuring(Effect.sync(() => requestAbort.abort())),
    );

    const discoveryBody = yield* fetchAndReadJson.pipe(
      Effect.timeoutOrElse({
        duration: timeoutMs,
        orElse: () =>
          Effect.fail(
            new Error(
              `${url.host} did not answer within ${timeoutMs / 1000} seconds`,
            ),
          ),
      }),
    );

    const discovery = yield* Effect.try({
      try: () => memexInstanceDiscoverySchema.parse(discoveryBody),
      catch: (error) => error,
    });
    if (discovery.publicOrigin !== endpoints.publicOrigin) {
      return yield* Effect.fail(
        new Error(
          `Instance advertises ${discovery.publicOrigin}, not ${endpoints.publicOrigin}`,
        ),
      );
    }
    const realtime = yield* Effect.try({
      try: () => new URL(discovery.realtimeUrl),
      catch: (error) => error,
    });
    const compatibilityOrigin = yield* Effect.try({
      try: () => new URL(discovery.compatibilityUrl).origin,
      catch: (error) => error,
    });
    if (
      discovery.permissionOrigins.some(
        (pattern) => pattern !== `${url.origin}/*`,
      ) ||
      compatibilityOrigin !== url.origin ||
      realtime.host !== url.host ||
      realtime.protocol !== (url.protocol === "https:" ? "wss:" : "ws:")
    ) {
      return yield* Effect.fail(
        new Error(
          "The instance must serve all Memex endpoints on its public origin",
        ),
      );
    }
    return discovery;
  });
}

export async function discoverMemexInstance(
  publicOrigin: string,
  options?: {
    signal?: AbortSignal;
    timeoutMs?: number;
  },
): Promise<DiscoveredMemexInstance> {
  const signal = options?.signal;
  signal?.throwIfAborted();
  const exit = await Effect.runPromiseExit(
    discoverMemexInstanceEffect(publicOrigin, options),
    { signal },
  );
  signal?.throwIfAborted();
  if (Exit.isSuccess(exit)) return exit.value;
  const expected = Cause.findError(exit.cause);
  if (Result.isSuccess(expected)) throw expected.success;
  throw Cause.squash(exit.cause);
}
