import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  IMAGE_CONVERSION_DEFAULT_QUALITY,
  IMAGE_CONVERSION_MAX_INPUT_BYTES,
} from "./worker-config.mjs";
import { resolveFfmpegBin } from "./ffmpeg-process.mjs";
import {
  createStageError,
  createTimeoutError,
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

export async function convertImageBufferToWebp({
  inputBuffer,
  maxHeight = null,
  maxWidth = null,
  quality = IMAGE_CONVERSION_DEFAULT_QUALITY,
  requestId,
}) {
  if (!Buffer.isBuffer(inputBuffer) || inputBuffer.length === 0) {
    throw Object.assign(new Error("Missing image body"), {
      statusCode: 400,
    });
  }

  return new Promise((resolve, reject) => {
    const startedAt = Date.now();
    const ffmpegBin = resolveFfmpegBin();
    const scaleFilter = buildImageScaleFilter({ maxHeight, maxWidth });
    let tempDir;
    let outputPath;
    let ffmpeg;
    const stderrChunks = [];
    let settled = false;

    const settle = (handler) => (value) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timeoutHandle);
      Promise.resolve(
        tempDir ? rm(tempDir, { force: true, recursive: true }) : undefined,
      )
        .catch(() => {})
        .finally(() => handler(value));
    };
    const rejectOnce = settle(reject);
    const resolveOnce = settle(resolve);

    const timeoutHandle = setTimeout(() => {
      ffmpeg?.kill("SIGKILL");
      rejectOnce(
        createStageError(
          "image-to-webp",
          createTimeoutError(
            `image conversion timed out after ${IMAGE_CONVERSION_TIMEOUT_MS}ms`,
          ),
          {
            ffmpegBin,
            requestId,
            timeoutMs: IMAGE_CONVERSION_TIMEOUT_MS,
          },
        ),
      );
    }, IMAGE_CONVERSION_TIMEOUT_MS);

    (async () => {
      tempDir = await mkdtemp(join(tmpdir(), "memex-image-webp-"));
      outputPath = join(tempDir, "output.webp");
      const args = [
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
      ];
      ffmpeg = spawn(ffmpegBin, args, {
        stdio: ["pipe", "ignore", "pipe"],
      });

      logStage(requestId, "image-to-webp ffmpeg started", {
        inputBytes: inputBuffer.length,
        maxHeight,
        maxWidth,
        quality,
        timeoutMs: IMAGE_CONVERSION_TIMEOUT_MS,
        ffmpegBin,
      });

      ffmpeg.stderr.on("data", (chunk) => {
        stderrChunks.push(Buffer.from(chunk));
      });
      // ffmpeg can exit before consuming stdin when the source format is
      // unsupported (for example an SVG on an image-only build). Without
      // a stream error handler Node treats the resulting EPIPE as
      // unhandled and terminates this service instead of returning the
      // ffmpeg diagnostic to the caller.
      ffmpeg.stdin.on("error", (error) => {
        if (error.code === "EPIPE") {
          return;
        }

        rejectOnce(
          createStageError("image-to-webp", error, {
            ffmpegBin,
            requestId,
          }),
        );
      });
      ffmpeg.on("error", (error) => {
        rejectOnce(
          createStageError("image-to-webp", error, {
            ffmpegBin,
            requestId,
          }),
        );
      });
      ffmpeg.on("close", async (code, signal) => {
        if (code !== 0) {
          rejectOnce(
            createStageError(
              "image-to-webp",
              new Error(
                `ffmpeg exited with code ${code}, signal ${signal}: ${Buffer.concat(stderrChunks).toString("utf8").slice(0, 500)}`,
              ),
              {
                code,
                ffmpegBin,
                requestId,
                signal,
              },
            ),
          );
          return;
        }

        let outputBuffer;
        try {
          outputBuffer = await readFile(outputPath);
        } catch (error) {
          rejectOnce(
            createStageError("image-to-webp", error, {
              ffmpegBin,
              requestId,
            }),
          );
          return;
        }

        if (outputBuffer.length === 0) {
          rejectOnce(
            createStageError(
              "image-to-webp",
              new Error("ffmpeg produced an empty WebP output"),
              {
                ffmpegBin,
                requestId,
              },
            ),
          );
          return;
        }

        const durationMs = Date.now() - startedAt;
        logStage(requestId, "image-to-webp ffmpeg succeeded", {
          durationMs,
          inputBytes: inputBuffer.length,
          outputBytes: outputBuffer.length,
          quality,
        });
        resolveOnce({
          buffer: outputBuffer,
          durationMs,
          inputBytes: inputBuffer.length,
          outputBytes: outputBuffer.length,
          quality,
        });
      });

      ffmpeg.stdin.end(inputBuffer);
    })().catch(rejectOnce);
  });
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

async function fetchRemoteImageBuffer({ maxBytes, requestId, sourceUrl }) {
  const fetchStartedAt = Date.now();
  const { response } = await fetchPublicRemoteUrl(sourceUrl, {
    headers: {
      Accept: "image/webp,image/*,*/*;q=0.8",
      "User-Agent":
        "Mozilla/5.0 (compatible; MemexBot/1.0; +https://memex.garden)",
    },
  });

  if (!response.ok) {
    throw Object.assign(
      new Error(`Failed to fetch remote image: ${response.status}`),
      {
        statusCode: 422,
      },
    );
  }

  const contentLength = Number.parseInt(
    response.headers.get("content-length") ?? "",
    10,
  );
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw Object.assign(
      new Error(`Remote image exceeds ${maxBytes} byte image conversion limit`),
      {
        statusCode: 413,
      },
    );
  }

  const reader = response.body?.getReader();
  if (!reader) {
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > maxBytes) {
      throw Object.assign(
        new Error(
          `Remote image exceeds ${maxBytes} byte image conversion limit`,
        ),
        {
          statusCode: 413,
        },
      );
    }
    return buffer;
  }

  const chunks = [];
  let totalBytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    const chunk = Buffer.from(value);
    totalBytes += chunk.length;
    if (totalBytes > maxBytes) {
      await reader.cancel();
      throw Object.assign(
        new Error(
          `Remote image exceeds ${maxBytes} byte image conversion limit`,
        ),
        {
          statusCode: 413,
        },
      );
    }
    chunks.push(chunk);
  }

  const buffer = Buffer.concat(chunks);
  logStage(requestId, "remote image download succeeded", {
    durationMs: Date.now() - fetchStartedAt,
    inputBytes: buffer.length,
    sourceUrl,
  });
  return buffer;
}

async function uploadWebpToSignedUploadUrl({
  buffer,
  path,
  requestId,
  signedUploadUrl,
  upsert,
}) {
  const uploadStartedAt = Date.now();
  const response = await fetch(signedUploadUrl, {
    method: "PUT",
    headers: {
      "cache-control": "max-age=3600",
      "content-type": "image/webp",
      "x-upsert": upsert ? "true" : "false",
    },
    body: buffer,
  });

  if (!response.ok) {
    const responseText = await response.text().catch(() => "");
    throw Object.assign(
      new Error(
        `Signed storage upload failed with status ${response.status}: ${normalizeErrorBodySnippet(responseText)}`,
      ),
      {
        statusCode: 502,
      },
    );
  }

  logStage(requestId, "remote image WebP upload succeeded", {
    durationMs: Date.now() - uploadStartedAt,
    outputBytes: buffer.length,
    path,
  });
}

export async function convertRemoteImageToWebpAndUpload({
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
  const inputBuffer = await fetchRemoteImageBuffer({
    maxBytes: IMAGE_CONVERSION_MAX_INPUT_BYTES,
    requestId,
    sourceUrl,
  });
  const converted = await convertImageBufferToWebp({
    inputBuffer,
    maxHeight,
    maxWidth,
    quality,
    requestId,
  });
  await uploadWebpToSignedUploadUrl({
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
}
