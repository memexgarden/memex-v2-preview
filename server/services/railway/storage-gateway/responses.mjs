import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import * as Effect from "effect/Effect";
import { attempt, attemptSync } from "./effects.mjs";
import { imageProcessingError } from "./config.mjs";

/**
 * Sends the headers and streams the body, which belongs to the scope of the
 * request. A body that fails closes the connection, because the client already
 * has the status.
 */
export const sendObject = Effect.fnUntraced(function* (
  res,
  { status, headers, body },
) {
  yield* attemptSync(() => res.writeHead(status, headers));
  if (!body) {
    res.end();
    return;
  }
  yield* attempt((signal) => pipeline(body, res, { signal }));
});

function sendNotModified(res, { head, response }) {
  const headers = {
    "cache-control": head.CacheControl ?? "no-cache",
  };
  for (const header of ["etag", "vary", "last-modified"]) {
    const value = response.headers.get(header);
    if (value) headers[header] = value;
  }
  if (!headers.etag && head.ETag) headers.etag = head.ETag;
  if (!headers["last-modified"] && head.LastModified) {
    headers["last-modified"] = head.LastModified.toUTCString();
  }
  res.writeHead(304, headers).end();
}

function createRenderError(status, rawText) {
  let message = rawText;
  try {
    const parsed = JSON.parse(rawText);
    if (typeof parsed?.error === "string" && parsed.error.trim()) {
      message = parsed.error.trim();
    } else if (typeof parsed?.message === "string" && parsed.message.trim()) {
      message = parsed.message.trim();
    }
  } catch {
    // Keep raw text when the worker did not return JSON.
  }
  return imageProcessingError(status >= 500 ? 500 : 400, status, message);
}

export const sendRenderedImage = Effect.fnUntraced(function* ({
  method,
  res,
  head,
  response,
}) {
  if (response.status === 304) {
    yield* attemptSync(() => sendNotModified(res, { head, response }));
    return;
  }
  if (!response.ok) {
    const text = yield* attempt(() => response.text()).pipe(
      Effect.orElseSucceed(() => ""),
    );
    return yield* Effect.fail(createRenderError(response.status, text.trim()));
  }
  const headers = {
    "cache-control": head.CacheControl ?? "no-cache",
    ...(head.ETag ? { etag: head.ETag } : {}),
    ...(head.LastModified
      ? { "last-modified": head.LastModified.toUTCString() }
      : {}),
  };
  for (const header of [
    "content-type",
    "content-length",
    "etag",
    "vary",
    "last-modified",
  ]) {
    const value = response.headers.get(header);
    if (value) headers[header] = value;
  }
  yield* sendObject(res, {
    status: 200,
    headers,
    body:
      method === "HEAD" || !response.body
        ? undefined
        : Readable.fromWeb(response.body),
  });
});
