import { once } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { Effect, Stream } from "effect";
import { attempt, attemptSync } from "./attempt";
import { runBoundaryEffect } from "./boundary-effect";

export class RequestBodyTooLargeError extends Error {}

export const readRequestBody = Effect.fnUntraced(function* (params: {
  request: IncomingMessage;
  maxBytes: number;
  tooLarge: () => Error;
}): Effect.fn.Return<Buffer<ArrayBuffer>, unknown> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  yield* Stream.fromAsyncIterable(
    params.request as AsyncIterable<Buffer>,
    (error) => error,
  ).pipe(
    Stream.runForEach((chunk) => {
      totalBytes += chunk.byteLength;
      if (totalBytes > params.maxBytes) return Effect.fail(params.tooLarge());
      chunks.push(chunk);
      return Effect.void;
    }),
    // Node closes the iterator only after its pending read, which can stall.
    Effect.onInterrupt(() => Effect.sync(() => params.request.destroy())),
  );
  return Buffer.concat(chunks);
});

type WebRequestParams = {
  request: IncomingMessage;
  url: URL;
  maxBodyBytes: number;
  /** Stream the body to the handler and notify the HTTP adapter on overflow. */
  onStreamBodyLimit?: (error: RequestBodyTooLargeError) => void;
  signal?: AbortSignal;
};

export const readWebRequest = Effect.fnUntraced(function* (
  params: WebRequestParams,
): Effect.fn.Return<Request, unknown> {
  const method = params.request.method ?? "GET";
  const headers = new Headers();
  for (const [name, value] of Object.entries(params.request.headers)) {
    if (Array.isArray(value)) {
      for (const item of value) headers.append(name, item);
    } else if (value != null) {
      headers.set(name, value);
    }
  }

  const init: RequestInit & { duplex?: "half" } = {
    method,
    headers,
    signal: params.signal,
  };
  if (method !== "GET" && method !== "HEAD") {
    const tooLarge = () =>
      new RequestBodyTooLargeError(
        `Request body exceeds the ${params.maxBodyBytes}-byte limit`,
      );
    if (
      Number(params.request.headers["content-length"]) > params.maxBodyBytes
    ) {
      return yield* Effect.fail(tooLarge());
    }
    if (params.onStreamBodyLimit) {
      let totalBytes = 0;
      const limit = new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          totalBytes += chunk.byteLength;
          if (totalBytes > params.maxBodyBytes) {
            const error = new RequestBodyTooLargeError();
            params.onStreamBodyLimit?.(error);
            controller.error(error);
            return;
          }
          controller.enqueue(chunk);
        },
      });
      const input = Readable.toWeb(params.request, {
        strategy: {
          highWaterMark: params.request.readableHighWaterMark,
          size: (chunk: Uint8Array) => chunk.byteLength,
        },
      }) as ReadableStream<Uint8Array>;
      init.body = input.pipeThrough(limit, { preventCancel: true });
      init.duplex = "half";
    } else {
      const body = yield* readRequestBody({
        request: params.request,
        maxBytes: params.maxBodyBytes,
        tooLarge,
      });
      if (body.byteLength > 0) init.body = body;
    }
  }
  return yield* attemptSync(() => new Request(params.url, init));
});

export function toWebRequest(params: WebRequestParams): Promise<Request> {
  return runBoundaryEffect(readWebRequest(params));
}

type WebResponseParams = {
  requestMethod: string;
  source: Response;
  target: ServerResponse;
  signal?: AbortSignal;
};

/** Ends when nobody can receive the rest of the answer. */
function waitForDisconnect({
  target,
  signal,
}: WebResponseParams): Effect.Effect<void> {
  return Effect.callback((resume) => {
    const onDisconnect = () => resume(Effect.void);
    if (signal?.aborted || target.destroyed) {
      onDisconnect();
      return;
    }
    target.once("close", onDisconnect);
    signal?.addEventListener("abort", onDisconnect, { once: true });
    return Effect.sync(() => {
      target.off("close", onDisconnect);
      signal?.removeEventListener("abort", onDisconnect);
    });
  });
}

const sendBody = Effect.fnUntraced(function* (
  reader: ReadableStreamDefaultReader<Uint8Array>,
  target: ServerResponse,
  isGone: () => boolean,
): Effect.fn.Return<void, unknown> {
  while (true) {
    const chunk = yield* attempt(() => reader.read());
    if (isGone()) return;
    if (chunk.done) break;
    if (!target.write(chunk.value)) {
      yield* Effect.tryPromise({
        try: (signal) => once(target, "drain", { signal }),
        catch: (error) => error,
      });
    }
  }
  target.end();
});

export const sendWebResponse = Effect.fnUntraced(function* (
  params: WebResponseParams,
): Effect.fn.Return<void, unknown> {
  const { source, target, signal } = params;
  const isGone = () =>
    Boolean(signal?.aborted) || target.destroyed || target.writableEnded;
  // A source that never confirms its stop must not hold the request.
  const stopSource = () => {
    void source.body?.cancel(signal?.reason).catch(() => undefined);
  };
  if (isGone()) return stopSource();

  yield* attemptSync(() => {
    const setCookies = source.headers.getSetCookie();
    source.headers.forEach((value, name) => {
      if (name.toLowerCase() !== "set-cookie") target.setHeader(name, value);
    });
    if (setCookies.length > 0) target.setHeader("Set-Cookie", setCookies);
    target.statusCode = source.status;
    if (source.statusText) target.statusMessage = source.statusText;
  });

  const { body } = source;
  if (params.requestMethod === "HEAD" || !body) {
    target.end();
    return stopSource();
  }
  // An event stream can stay silent for long, and Node holds the headers until
  // the first write. Other answers keep them, so that a source that fails
  // before its first part still gets an error status.
  if (source.headers.get("content-type")?.startsWith("text/event-stream")) {
    target.flushHeaders();
  }

  yield* Effect.acquireUseRelease(
    attemptSync(() => body.getReader()),
    (reader) =>
      Effect.raceFirst(
        sendBody(reader, target, isGone),
        waitForDisconnect(params),
      ),
    (reader) =>
      Effect.sync(() => {
        void reader.cancel(signal?.reason).catch(() => undefined);
        reader.releaseLock();
      }),
  ).pipe(
    // A disconnect can race with the producer already failing.
    Effect.catch((error) => (isGone() ? Effect.void : Effect.fail(error))),
  );
});

export function writeWebResponse(params: WebResponseParams): Promise<void> {
  return runBoundaryEffect(sendWebResponse(params));
}
