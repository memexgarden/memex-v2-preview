import { once } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";

export class RequestBodyTooLargeError extends Error {}

function checkBodySize(size: number, maxBytes: number): void {
  if (size > maxBytes) {
    throw new RequestBodyTooLargeError(
      `Request body exceeds the ${maxBytes}-byte limit`,
    );
  }
}

async function readRequestBody(
  request: IncomingMessage,
  maxBytes: number,
): Promise<ArrayBuffer | undefined> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buffer.byteLength;
    checkBodySize(totalBytes, maxBytes);
    chunks.push(buffer);
  }

  if (chunks.length === 0) {
    return undefined;
  }
  const body = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body.buffer;
}

export async function toWebRequest(params: {
  request: IncomingMessage;
  url: URL;
  maxBodyBytes: number;
  /** Stream the body to the handler and notify the HTTP adapter on overflow. */
  onStreamBodyLimit?: (error: RequestBodyTooLargeError) => void;
  signal?: AbortSignal;
}): Promise<Request> {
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
    checkBodySize(
      Number(params.request.headers["content-length"]),
      params.maxBodyBytes,
    );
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
      init.body = await readRequestBody(params.request, params.maxBodyBytes);
    }
  }
  return new Request(params.url, init);
}

export async function writeWebResponse(params: {
  requestMethod: string;
  source: Response;
  target: ServerResponse;
  signal?: AbortSignal;
}): Promise<void> {
  if (
    params.signal?.aborted ||
    params.target.destroyed ||
    params.target.writableEnded
  ) {
    await params.source.body
      ?.cancel(params.signal?.reason)
      .catch(() => undefined);
    return;
  }

  const setCookies = params.source.headers.getSetCookie();
  params.source.headers.forEach((value, name) => {
    if (name.toLowerCase() !== "set-cookie") {
      params.target.setHeader(name, value);
    }
  });
  if (setCookies.length > 0) {
    params.target.setHeader("Set-Cookie", setCookies);
  }
  params.target.statusCode = params.source.status;
  if (params.source.statusText) {
    params.target.statusMessage = params.source.statusText;
  }

  if (params.requestMethod === "HEAD" || !params.source.body) {
    if (!params.target.destroyed && !params.target.writableEnded) {
      params.target.end();
    }
    return;
  }

  const reader = params.source.body.getReader();
  const disconnected = new AbortController();
  const onClose = () => {
    if (disconnected.signal.aborted) return;
    disconnected.abort(params.signal?.reason);
    // A disconnect can race with the producer already failing.
    void reader.cancel(params.signal?.reason).catch(() => undefined);
  };
  params.target.once("close", onClose);
  params.signal?.addEventListener("abort", onClose, { once: true });
  try {
    while (
      !disconnected.signal.aborted &&
      !params.target.destroyed &&
      !params.target.writableEnded
    ) {
      let chunk: ReadableStreamReadResult<Uint8Array>;
      try {
        chunk = await reader.read();
      } catch (error) {
        if (disconnected.signal.aborted || params.target.destroyed) return;
        throw error;
      }
      if (
        chunk.done ||
        disconnected.signal.aborted ||
        params.target.destroyed ||
        params.target.writableEnded
      ) {
        break;
      }
      if (!params.target.write(chunk.value)) {
        try {
          await once(params.target, "drain", {
            signal: disconnected.signal,
          });
        } catch (error) {
          if (disconnected.signal.aborted || params.target.destroyed) return;
          throw error;
        }
      }
    }
    if (
      !disconnected.signal.aborted &&
      !params.target.destroyed &&
      !params.target.writableEnded
    ) {
      params.target.end();
    }
  } finally {
    params.target.off("close", onClose);
    params.signal?.removeEventListener("abort", onClose);
    reader.releaseLock();
  }
}
