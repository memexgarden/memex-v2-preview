import { Effect } from "effect";
import { io } from "./io.mjs";

export function parsePort(value, fallback, label) {
  const raw = value == null || value === "" ? fallback : Number(value);
  if (!Number.isInteger(raw) || raw <= 0 || raw > 65535) {
    throw new Error(`Invalid port for ${label}: ${String(value)}`);
  }
  return raw;
}

export function sendJson(res, statusCode, body, extraHeaders = {}) {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    ...extraHeaders,
  });
  res.end(JSON.stringify(body));
}

export function assertListeningOnPort(server, { port, label, fd }) {
  const address = server.address();
  const actualPort =
    address && typeof address === "object" ? address.port : null;
  if (actualPort !== port) {
    throw new Error(
      `[core] fd ${fd} for ${label} listens on port ${actualPort ?? "unknown"}, expected ${port}`,
    );
  }
}

export const listenHttpServer = Effect.fnUntraced(function* (
  server,
  { port, host, label, fd },
) {
  if (fd !== undefined) {
    yield* io(
      () =>
        new Promise((resolve, reject) => {
          server.once("error", reject);
          server.listen({ fd }, () => {
            server.off("error", reject);
            resolve();
          });
        }),
    );
    assertListeningOnPort(server, { port, label, fd });
    return;
  }
  yield* io(
    () =>
      new Promise((resolve, reject) => {
        const onError = (error) => {
          server.off("listening", onListening);
          reject(
            new Error(
              `[core] failed to bind ${label} on ${host}:${port}: ${error.message}`,
              { cause: error },
            ),
          );
        };
        const onListening = () => {
          server.off("error", onError);
          resolve();
        };
        server.once("error", onError);
        server.once("listening", onListening);
        server.listen({
          port,
          host,
          ...(host === "::" ? { ipv6Only: false } : {}),
        });
      }),
  );
});
