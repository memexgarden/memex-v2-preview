import * as Effect from "effect/Effect";
import { attempt, attemptSync } from "./effects.mjs";
import { errors } from "./errors.mjs";
import { validateUpload } from "./validate-upload.mjs";
import { classifyUserFile } from "./user-file.mjs";

const FILE_SIZE_LIMIT = 50 * 1024 * 1024;
const MULTIPART_OVERHEAD_LIMIT = 1024 * 1024;

// Node fails the next read when the client leaves.
const readBody = Effect.fnUntraced(function* (req, limit) {
  const iterator = req.iterator({ destroyOnReturn: false });
  const readChunks = Effect.gen(function* () {
    const chunks = [];
    let size = 0;
    while (true) {
      const { done, value } = yield* attempt(() => iterator.next());
      if (done) return Buffer.concat(chunks);
      size += value.length;
      if (size > limit) return yield* Effect.fail(errors.tooLarge());
      chunks.push(value);
    }
  });
  return yield* readChunks.pipe(
    Effect.ensuring(Effect.ignore(attempt(() => iterator.return()))),
  );
});

function parseJson(body) {
  if (body.length === 0) return {};
  let value;
  try {
    value = JSON.parse(body.toString("utf8"));
  } catch {
    throw errors.invalidRequest("Body is not valid JSON");
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw errors.invalidRequest("Body must be a JSON object");
  }
  return value;
}

/** `parse` turns the JSON object of the body into the input of the route. */
export const readJson = (req, parse) =>
  Effect.flatMap(readBody(req, 1024 * 1024), (body) =>
    attemptSync(() => parse(parseJson(body))),
  );

export function sendJson(res, status, body) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

function findMultipartBoundary(body, delimiter, offset) {
  let start = body.indexOf(delimiter, offset);
  while (start !== -1) {
    if (start === 0 || body.toString("utf8", start - 2, start) === "\r\n") {
      let end = start + delimiter.length;
      const closing = body.toString("utf8", end, end + 2) === "--";
      if (closing) end += 2;
      // A boundary line may end with spaces or tabs before its CRLF.
      while (body[end] === 0x20 || body[end] === 0x09) end++;
      if (
        (closing && end === body.length) ||
        body.toString("utf8", end, end + 2) === "\r\n"
      ) {
        return { start, end: end + 2, closing };
      }
    }
    start = body.indexOf(delimiter, start + delimiter.length);
  }
}

// The text fields and the first file part of a multipart/form-data body.
// Lenient like the storage API was: a file part may come without a name.
function parseMultipart(body, contentType) {
  const boundary = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType);
  if (!boundary) throw errors.invalidRequest("Invalid multipart body");
  const delimiter = Buffer.from(`--${boundary[1] ?? boundary[2]}`);
  const fields = new Map();
  let file;
  let current = findMultipartBoundary(body, delimiter, 0);
  while (current && !current.closing) {
    const next = findMultipartBoundary(body, delimiter, current.end);
    if (!next) throw errors.invalidRequest("Invalid multipart body");
    const part = body.subarray(current.end, next.start - 2);
    const headerEnd = part.indexOf("\r\n\r\n");
    if (headerEnd === -1) throw errors.invalidRequest("Invalid multipart body");
    const headers = part.subarray(0, headerEnd).toString("utf8");
    const content = part.subarray(headerEnd + 4);
    const disposition = /^content-disposition:(.*)$/im.exec(headers)?.[1] ?? "";
    const name = /\bname="([^"]*)"/i.exec(disposition)?.[1];
    const isFile = /\bfilename\*?=/i.test(disposition);
    if (isFile) {
      file ??= {
        body: content,
        contentType: /^content-type:\s*(.*)$/im.exec(headers)?.[1]?.trim(),
      };
    } else if (name !== undefined) {
      fields.set(name, content.toString("utf8"));
    }
    current = next;
  }
  return { fields, file };
}

/**
 * Aborts when the client leaves before it sent the full body. Without it the
 * store waits for the rest of a stream that never comes.
 */
function incompleteSignal(req) {
  const controller = new AbortController();
  const stop = () => {
    if (!req.complete) controller.abort();
  };
  if (req.destroyed) stop();
  else req.once("close", stop);
  return controller.signal;
}

export const readUpload = Effect.fnUntraced(function* (req, { bucket, name }) {
  const file = classifyUserFile(bucket, name);
  const upload = yield* readUploadBody(req, file != null);
  if (!file) return upload;
  return { ...upload, contentType: yield* validateUpload(file.kind, upload) };
});

function readForm(body, contentType) {
  const form = parseMultipart(body, contentType);
  if (!form.file) throw errors.invalidRequest("No file provided");
  if (form.file.body.length > FILE_SIZE_LIMIT) throw errors.tooLarge();
  const cacheTime = form.fields.get("cacheControl");
  return {
    body: form.file.body,
    contentLength: form.file.body.length,
    contentType:
      form.fields.get("contentType") ||
      form.file.contentType ||
      "application/octet-stream",
    cacheControl: cacheTime ? `max-age=${cacheTime}` : "no-cache",
  };
}

const readUploadBody = Effect.fnUntraced(function* (req, inspectBytes) {
  const contentType = req.headers["content-type"] ?? "";
  if (/^multipart\/form-data/i.test(contentType)) {
    const body = yield* readBody(
      req,
      FILE_SIZE_LIMIT + MULTIPART_OVERHEAD_LIMIT,
    );
    return yield* attemptSync(() => readForm(body, contentType));
  }

  const declaredLength = Number(req.headers["content-length"]);
  const hasLength =
    req.headers["content-length"] !== undefined &&
    Number.isSafeInteger(declaredLength) &&
    declaredLength >= 0;
  if (hasLength && declaredLength > FILE_SIZE_LIMIT) {
    return yield* Effect.fail(errors.tooLarge());
  }
  const upload = {
    contentType: contentType || "application/octet-stream",
    cacheControl: req.headers["cache-control"] ?? "no-cache",
  };
  // Keep streaming internal objects. User files must pass inspection before
  // any bytes reach storage, including requests with a Content-Length.
  if (hasLength && !inspectBytes) {
    return {
      ...upload,
      body: req,
      contentLength: declaredLength,
      incomplete: incompleteSignal(req),
    };
  }
  const body = yield* readBody(req, FILE_SIZE_LIMIT);
  return { ...upload, body, contentLength: body.length };
});
