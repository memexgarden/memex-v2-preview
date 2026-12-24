import type {
  IncomingHttpHeaders,
  IncomingMessage,
  ServerResponse,
} from "node:http";
import { Effect, Stream } from "effect";
import {
  AI_RUNTIME_SOURCE_PROTOCOL_HEADER,
  AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_VERSION,
} from "@app/common/features/ai-runtime/types";

const MAX_REQUEST_BODY_BYTES = 1024 * 1024;
const MAX_JSON_RESPONSE_BYTES = 5 * 1024 * 1024;
const FORWARDED_REQUEST_HEADERS = [
  "accept",
  "content-type",
  "last-event-id",
  "mcp-protocol-version",
  "mcp-session-id",
] as const;
const FORWARDED_RESPONSE_HEADERS = [
  "cache-control",
  "content-type",
  "mcp-session-id",
] as const;

export function writeText(
  response: ServerResponse,
  status: number,
  text: string,
): void {
  response.writeHead(status, {
    "Content-Type": "text/plain; charset=utf-8",
    "Cache-Control": "no-store",
  });
  response.end(text);
}

export function readHeader(
  headers: IncomingHttpHeaders,
  name: string,
): string | undefined {
  const value = headers[name];
  return Array.isArray(value) ? value[0] : value;
}

export function readRequestBody(
  request: IncomingMessage,
): Effect.Effect<Buffer, unknown> {
  return Effect.gen(function* () {
    const declaredLength = Number(
      readHeader(request.headers, "content-length"),
    );
    if (
      Number.isFinite(declaredLength) &&
      declaredLength > MAX_REQUEST_BODY_BYTES
    ) {
      return yield* Effect.fail(new Error("request_too_large"));
    }
    const chunks: Buffer[] = [];
    let size = 0;
    yield* Stream.fromAsyncIterable<Buffer, unknown>(
      request,
      (error) => error,
    ).pipe(
      Stream.runForEach((chunk) => {
        size += chunk.length;
        if (size > MAX_REQUEST_BODY_BYTES) {
          return Effect.fail(new Error("request_too_large"));
        }
        chunks.push(chunk);
        return Effect.void;
      }),
    );
    return Buffer.concat(chunks);
  });
}

/** The body of a source result, or nothing when it is too large. */
export function readSourceBody(
  upstreamResponse: Response,
): Effect.Effect<Buffer | undefined, unknown> {
  const { body } = upstreamResponse;
  if (!body) return Effect.succeed(Buffer.alloc(0));
  return Effect.acquireUseRelease(
    Effect.sync(() => body.getReader()),
    (reader) =>
      Effect.gen(function* () {
        const chunks: Uint8Array[] = [];
        let size = 0;
        while (true) {
          const { done, value } = yield* Effect.tryPromise({
            try: () => reader.read(),
            catch: (error) => error,
          });
          if (done) return Buffer.concat(chunks, size);
          size += value.byteLength;
          if (size > MAX_JSON_RESPONSE_BYTES) {
            yield* Effect.tryPromise({
              try: () => reader.cancel(),
              catch: (error) => error,
            });
            return undefined;
          }
          chunks.push(value);
        }
      }),
    (reader) => Effect.sync(() => reader.releaseLock()),
  );
}

export function discardBody(
  upstreamResponse: Response,
): Effect.Effect<void, unknown> {
  return Effect.tryPromise({
    try: async () => upstreamResponse.body?.cancel(),
    catch: (error) => error,
  });
}

export function copyAllowedRequestHeaders(
  incoming: IncomingHttpHeaders,
  upstream: URL,
  authorization: string,
): Headers {
  const headers = new Headers();
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const value = readHeader(incoming, name);
    if (value) headers.set(name, value);
  }
  headers.set("authorization", authorization);
  headers.set("host", upstream.host);
  headers.set(
    AI_RUNTIME_SOURCE_PROTOCOL_HEADER,
    String(AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_VERSION),
  );
  return headers;
}

export function copyAllowedResponseHeaders(
  upstreamResponse: Response,
): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const name of FORWARDED_RESPONSE_HEADERS) {
    const value = upstreamResponse.headers.get(name);
    if (value) headers[name] = value;
  }
  return headers;
}
