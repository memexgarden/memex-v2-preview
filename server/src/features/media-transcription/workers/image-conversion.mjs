import { Effect } from "effect";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  IMAGE_CONVERSION_DEFAULT_QUALITY,
  IMAGE_CONVERSION_MAX_INPUT_BYTES,
} from "./worker-config.mjs";
import {
  collectOutput,
  resolveFfmpegBin,
  spawnFfmpeg,
} from "./ffmpeg-process.mjs";
import {
  attempt,
  fetchResponse,
  withTempDir,
  withTimeLimit,
} from "./worker-effects.mjs";
import {
  createStageError,
  normalizeErrorBodySnippet,
} from "./worker-errors.mjs";
import { logStage } from "./stage-log.mjs";
import {
  isRecord,
  parseBooleanOption,
  parseIntegerInRange,
  parseOptionalPositiveInteger,
} from "./request-values.mjs";
import { fetchPublicRemoteUrl } from "./remote-destination.mjs";

const IMAGE_CONVERSION_TIMEOUT_MS = Number.parseInt(
  process.env.IMAGE_CONVERSION_TIMEOUT_MS ?? String(60 * 1000),
  10,
);
const REMOTE_IMAGE_CONVERSION_DEFAULT_MAX_DIMENSION = Number.parseInt(
  process.env.REMOTE_IMAGE_CONVERSION_DEFAULT_MAX_DIMENSION ?? "1200",
  10,
);

function buildImageScaleFilter({ maxHeight, maxWidth }) {
  if (!maxHeight && !maxWidth) {
    return null;
  }

  if (maxWidth && maxHeight) {
    return `scale='min(iw,${maxWidth})':'min(ih,${maxHeight})':force_original_aspect_ratio=decrease`;
  }

  if (maxWidth) {
    return `scale='min(iw,${maxWidth})':-2`;
  }

  return `scale=-2:'min(ih,${maxHeight})'`;
}

export function convertImageBufferToWebp({
  inputBuffer,
  maxHeight = null,
  maxWidth = null,
  quality = IMAGE_CONVERSION_DEFAULT_QUALITY,
  requestId,
}) {
  return Effect.gen(function* () {
    if (!Buffer.isBuffer(inputBuffer) || inputBuffer.length === 0) {
      return yield* Effect.fail(
        Object.assign(new Error("Missing image body"), { statusCode: 400 }),
      );
    }

    const startedAt = Date.now();
    const ffmpegBin = resolveFfmpegBin();
    const failStage = (error, details = {}) =>
      createStageError("image-to-webp", error, {
        ffmpegBin,
        requestId,
        ...details,
      });
    logStage(requestId, "image-to-webp ffmpeg started", {
      inputBytes: inputBuffer.length,
      maxHeight,
      maxWidth,
      quality,
      timeoutMs: IMAGE_CONVERSION_TIMEOUT_MS,
      ffmpegBin,
    });

    const outputBuffer = yield* withTimeLimit(
      withTempDir("memex-image-webp-", (tempDir) =>
        encodeWebp({
          failStage,
          inputBuffer,
          outputPath: join(tempDir, "output.webp"),
          quality,
          scaleFilter: buildImageScaleFilter({ maxHeight, maxWidth }),
        }),
      ),
      {
        message: "image conversion timed out",
        milliseconds: IMAGE_CONVERSION_TIMEOUT_MS,
        toError: (error) =>
          failStage(error, { timeoutMs: IMAGE_CONVERSION_TIMEOUT_MS }),
      },
    );

    const durationMs = Date.now() - startedAt;
    logStage(requestId, "image-to-webp ffmpeg succeeded", {
      durationMs,
      inputBytes: inputBuffer.length,
      outputBytes: outputBuffer.length,
      quality,
    });
    return {
      buffer: outputBuffer,
      durationMs,
      inputBytes: inputBuffer.length,
      outputBytes: outputBuffer.length,
      quality,
    };
  });
}

function encodeWebp({
  failStage,
  inputBuffer,
  outputPath,
  quality,
  scaleFilter,
}) {
  return Effect.gen(function* () {
    // ffmpeg can exit before it has read the image when the format is not
    // supported, for example an SVG. Its exit then explains the failure.
    const { child, ended } = yield* spawnFfmpeg({
      args: [
        "-hide_banner",
        "-loglevel",
        "error",
        "-protocol_whitelist",
        "pipe",
        "-i",
        "pipe:0",
        "-map",
        "0:v:0",
        ...(scaleFilter ? ["-vf", scaleFilter] : []),
        "-c:v",
        "libwebp",
        "-quality",
        String(quality),
        "-compression_level",
        "6",
        "-f",
        "webp",
        outputPath,
      ],
      stdinText: inputBuffer,
      stdio: ["pipe", "ignore", "pipe"],
    });
    const readStderr = collectOutput(child.stderr);
    const { code, signal } = yield* ended.pipe(
      Effect.mapError((error) => failStage(error)),
    );
    if (code !== 0) {
      return yield* Effect.fail(
        failStage(
          new Error(
            `ffmpeg exited with code ${code}, signal ${signal}: ${readStderr().toString("utf8").slice(0, 500)}`,
          ),
          { code, signal },
        ),
      );
    }

    const outputBuffer = yield* attempt((abort) =>
      readFile(outputPath, { signal: abort }),
    ).pipe(Effect.mapError((error) => failStage(error)));
    if (outputBuffer.length === 0) {
      return yield* Effect.fail(
        failStage(new Error("ffmpeg produced an empty WebP output")),
      );
    }
    return outputBuffer;
  }).pipe(Effect.scoped);
}

export function normalizeRemoteImageConversionPayload(payload) {
  if (!isRecord(payload)) {
    throw Object.assign(new Error("Request body must be a JSON object"), {
      statusCode: 400,
    });
  }

  const sourceUrl = String(payload.sourceUrl ?? "").trim();
  let parsedSourceUrl;
  try {
    parsedSourceUrl = new URL(sourceUrl);
  } catch {
    throw Object.assign(new Error("sourceUrl must be a valid URL"), {
      statusCode: 400,
    });
  }

  if (
    parsedSourceUrl.protocol !== "http:" &&
    parsedSourceUrl.protocol !== "https:"
  ) {
    throw Object.assign(new Error("sourceUrl must use http or https"), {
      statusCode: 400,
    });
  }

  const bucket = String(payload.bucket ?? "").trim();
  if (bucket !== "images") {
    throw Object.assign(
      new Error("Only the images bucket is supported for remote conversion"),
      {
        statusCode: 400,
      },
    );
  }

  const path = String(payload.path ?? "")
    .trim()
    .replace(/^\/+/, "");
  const isSupportedImagePath =
    path.startsWith("images/og_meta/") || path.startsWith("images/global/");
  if (!isSupportedImagePath || path.includes("..")) {
    throw Object.assign(
      new Error(
        "Only images/og_meta/ and images/global/ storage paths are supported",
      ),
      {
        statusCode: 400,
      },
    );
  }

  const signedUploadUrl = String(payload.signedUploadUrl ?? "").trim();
  let parsedSignedUploadUrl;
  try {
    parsedSignedUploadUrl = new URL(signedUploadUrl);
  } catch {
    throw Object.assign(new Error("signedUploadUrl must be a valid URL"), {
      statusCode: 400,
    });
  }

  if (
    parsedSignedUploadUrl.protocol !== "http:" &&
    parsedSignedUploadUrl.protocol !== "https:"
  ) {
    throw Object.assign(new Error("signedUploadUrl must use http or https"), {
      statusCode: 400,
    });
  }

  const expectedSignedPath = `/object/upload/sign/images/${path}`;
  if (!parsedSignedUploadUrl.pathname.endsWith(expectedSignedPath)) {
    throw Object.assign(
      new Error("signedUploadUrl does not match the requested storage path"),
      {
        statusCode: 400,
      },
    );
  }

  if (!parsedSignedUploadUrl.searchParams.has("token")) {
    throw Object.assign(
      new Error("signedUploadUrl must include an upload token"),
      {
        statusCode: 400,
      },
    );
  }

  const defaultMaxDimension = Number.isFinite(
    REMOTE_IMAGE_CONVERSION_DEFAULT_MAX_DIMENSION,
  )
    ? REMOTE_IMAGE_CONVERSION_DEFAULT_MAX_DIMENSION
    : 1200;

  return {
    bucket,
    maxHeight:
      parseOptionalPositiveInteger(payload.maxHeight) ?? defaultMaxDimension,
    maxWidth:
      parseOptionalPositiveInteger(payload.maxWidth) ?? defaultMaxDimension,
    path,
    quality: parseIntegerInRange(
      payload.quality,
      IMAGE_CONVERSION_DEFAULT_QUALITY,
      1,
      100,
    ),
    signedUploadUrl: parsedSignedUploadUrl.toString(),
    sourceUrl: parsedSourceUrl.toString(),
    upsert: parseBooleanOption(payload.upsert, true),
  };
}

function createImageSizeError(maxBytes) {
  return Object.assign(
    new Error(`Remote image exceeds ${maxBytes} byte image conversion limit`),
    { statusCode: 413 },
  );
}

function readLimitedBody(body, maxBytes) {
  return Effect.gen(function* () {
    const chunks = [];
    let totalBytes = 0;
    if (!body) return Buffer.alloc(0);
    const reader = body.getReader();
    while (true) {
      const { done, value } = yield* attempt(() => reader.read());
      if (done) break;
      totalBytes += value.length;
      if (totalBytes > maxBytes) {
        return yield* Effect.fail(createImageSizeError(maxBytes));
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks);
  });
}

function fetchRemoteImageBuffer({ maxBytes, requestId, sourceUrl }) {
  return Effect.gen(function* () {
    const fetchStartedAt = Date.now();
    const { response } = yield* fetchPublicRemoteUrl(sourceUrl, {
      headers: {
        Accept: "image/webp,image/*,*/*;q=0.8",
        "User-Agent":
          "Mozilla/5.0 (compatible; MemexBot/1.0; +https://memex.garden)",
      },
    });
    if (!response.ok) {
      return yield* Effect.fail(
        Object.assign(
          new Error(`Failed to fetch remote image: ${response.status}`),
          { statusCode: 422 },
        ),
      );
    }

    const contentLength = Number.parseInt(
      response.headers.get("content-length") ?? "",
      10,
    );
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      return yield* Effect.fail(createImageSizeError(maxBytes));
    }

    const buffer = yield* readLimitedBody(response.body, maxBytes);
    logStage(requestId, "remote image download succeeded", {
      durationMs: Date.now() - fetchStartedAt,
      inputBytes: buffer.length,
      sourceUrl,
    });
    return buffer;
  }).pipe(Effect.scoped, (download) =>
    withTimeLimit(download, {
      message: "remote image download timed out",
      milliseconds: IMAGE_CONVERSION_TIMEOUT_MS,
    }),
  );
}

function uploadWebpToSignedUploadUrl({
  buffer,
  path,
  requestId,
  signedUploadUrl,
  upsert,
}) {
  return Effect.gen(function* () {
    const uploadStartedAt = Date.now();
    yield* withTimeLimit(
      Effect.gen(function* () {
        const response = yield* fetchResponse(signedUploadUrl, {
          method: "PUT",
          headers: {
            "cache-control": "max-age=3600",
            "content-type": "image/webp",
            "x-upsert": upsert ? "true" : "false",
          },
          body: buffer,
        });
        if (!response.ok) {
          const responseText = yield* attempt(() => response.text()).pipe(
            Effect.orElseSucceed(() => ""),
          );
          return yield* Effect.fail(
            Object.assign(
              new Error(
                `Signed storage upload failed with status ${response.status}: ${normalizeErrorBodySnippet(responseText)}`,
              ),
              { statusCode: 502 },
            ),
          );
        }
      }).pipe(Effect.scoped),
      {
        message: "signed storage upload timed out",
        milliseconds: IMAGE_CONVERSION_TIMEOUT_MS,
      },
    );
    logStage(requestId, "remote image WebP upload succeeded", {
      durationMs: Date.now() - uploadStartedAt,
      outputBytes: buffer.length,
      path,
    });
  });
}

export function convertRemoteImageToWebpAndUpload({
  bucket,
  maxHeight,
  maxWidth,
  path,
  quality,
  requestId,
  signedUploadUrl,
  sourceUrl,
  upsert,
}) {
  return Effect.gen(function* () {
    const inputBuffer = yield* fetchRemoteImageBuffer({
      maxBytes: IMAGE_CONVERSION_MAX_INPUT_BYTES,
      requestId,
      sourceUrl,
    });
    const converted = yield* convertImageBufferToWebp({
      inputBuffer,
      maxHeight,
      maxWidth,
      quality,
      requestId,
    });
    yield* uploadWebpToSignedUploadUrl({
      buffer: converted.buffer,
      path,
      requestId,
      signedUploadUrl,
      upsert,
    });

    return {
      bucket,
      contentType: "image/webp",
      inputBytes: converted.inputBytes,
      maxHeight,
      maxWidth,
      outputBytes: converted.outputBytes,
      path,
      quality: converted.quality,
      sourceUrl,
    };
  });
}
