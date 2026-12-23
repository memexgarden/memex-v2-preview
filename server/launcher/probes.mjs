import { Effect } from "effect";
import { io, guarded } from "./io.mjs";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { get as httpGet } from "node:http";
import { get as httpsGet } from "node:https";

export const httpReady = Effect.fnUntraced(function* (
  url,
  { acceptStatuses, ...options } = {},
) {
  try {
    const response = yield* guarded(
      io((signal) =>
        fetch(url, {
          ...options,
          signal: AbortSignal.any([signal, AbortSignal.timeout(3_000)]),
        }),
      ),
    );
    yield* guarded(io(() => response.arrayBuffer()));
    if (Array.isArray(acceptStatuses)) {
      return acceptStatuses.includes(response.status);
    }
    return response.ok;
  } catch {
    return false;
  }
});

export const realtimeReadyOnPort = Effect.fnUntraced(function* ({
  port,
  tenantName = "realtime-dev",
}) {
  return yield* io(
    (signal) =>
      new Promise((resolve) => {
        const request = httpGet(
          `http://127.0.0.1:${port}/api/ping`,
          {
            signal,
            headers: { Host: tenantName },
          },
          (response) => {
            response.resume();
            resolve(response.statusCode === 200);
          },
        );
        request.setTimeout(3_000, () => request.destroy());
        request.on("error", () => resolve(false));
      }),
  );
});

export const restReadyOnPort = Effect.fnUntraced(function* ({ adminPort }) {
  return yield* httpReady(`http://127.0.0.1:${adminPort}/ready`);
});

export const objectStorageReadyOnPort = Effect.fnUntraced(function* ({ port }) {
  return yield* httpReady(`http://127.0.0.1:${port}/healthz`);
});

export const qdrantReadyOnPort = Effect.fnUntraced(function* ({
  port,
  useTls = false,
  certPath = "",
  apiKey = "",
}) {
  if (!useTls) {
    return yield* httpReady(`http://127.0.0.1:${port}/readyz`, {
      headers: { "api-key": apiKey },
    });
  }
  if (!certPath || !existsSync(certPath)) return false;
  const ca = yield* io((signal) => readFile(certPath, { signal }));
  return yield* io(
    (signal) =>
      new Promise((resolve) => {
        const request = httpsGet(
          `https://127.0.0.1:${port}/readyz`,
          {
            ca,
            signal,
            headers: { "api-key": apiKey },
          },
          (response) => {
            response.resume();
            resolve(response.statusCode === 200);
          },
        );
        request.setTimeout(3_000, () => request.destroy());
        request.on("error", () => resolve(false));
      }),
  );
});
