import { Effect } from "effect";
import {
  attachContainerRequestLifecycleLogging,
  extractIncomingHeader,
  readJsonBody,
  readRequestBuffer,
  rejectUnauthorizedRequest,
  sendJson,
  sendRequestError,
} from "./http-messages.mjs";
import { normalizeRemoteImageConversionPayload } from "./image-conversion.mjs";
import {
  parseIntegerInRange,
  parseOptionalPositiveInteger,
} from "./request-values.mjs";
import { logStage } from "./stage-log.mjs";
import {
  IMAGE_CONVERSION_DEFAULT_QUALITY,
  IMAGE_CONVERSION_MAX_INPUT_BYTES,
} from "./worker-config.mjs";
import { attempt, attemptSync } from "./worker-effects.mjs";

function sendConversionError({ error, fallback, requestId, response }) {
  sendRequestError({
    error: error instanceof Error ? error.message : fallback,
    requestId,
    response,
    status:
      Number.isInteger(error?.statusCode) &&
      error.statusCode >= 400 &&
      error.statusCode <= 599
        ? error.statusCode
        : 422,
  });
}

export function handleRemoteImageConversion({
  convertRemoteImageToWebpAndUpload,
  request,
  requestId,
  response,
}) {
  return Effect.gen(function* () {
    const route = "/convert-remote-image-to-webp";
    const { method } = request;
    attachContainerRequestLifecycleLogging({
      method,
      request,
      requestId,
      response,
      route,
    });
    logStage(requestId, "Received remote image conversion API request", {
      method,
      route,
    });
    if (rejectUnauthorizedRequest({ request, requestId, response })) {
      return;
    }

    yield* Effect.gen(function* () {
      const body = yield* readJsonBody(request);
      const payload = yield* attemptSync(() =>
        normalizeRemoteImageConversionPayload(body),
      );
      const result = yield* convertRemoteImageToWebpAndUpload({
        ...payload,
        requestId,
      });

      sendJson(
        response,
        200,
        { ...result, requestId },
        { "cache-control": "no-store", "x-request-id": requestId },
      );
    }).pipe(
      Effect.catch((error) =>
        Effect.sync(() =>
          sendConversionError({
            error,
            fallback: "Remote image conversion failed",
            requestId,
            response,
          }),
        ),
      ),
    );
  });
}

export function handleImageConversion({
  convertImageBufferToWebp,
  request,
  requestId,
  response,
  url,
}) {
  return Effect.gen(function* () {
    const route = "/convert-image-to-webp";
    const { method } = request;
    attachContainerRequestLifecycleLogging({
      method,
      request,
      requestId,
      response,
      route,
    });
    logStage(requestId, "Received image conversion API request", {
      method,
      route,
    });
    if (rejectUnauthorizedRequest({ request, requestId, response })) {
      return;
    }

    yield* Effect.gen(function* () {
      const inputBuffer = yield* attempt(() =>
        readRequestBuffer(request, {
          maxBytes: IMAGE_CONVERSION_MAX_INPUT_BYTES,
        }),
      );
      const quality = parseIntegerInRange(
        url.searchParams.get("quality") ??
          extractIncomingHeader(request, "x-webp-quality"),
        IMAGE_CONVERSION_DEFAULT_QUALITY,
        1,
        100,
      );
      const maxWidth = parseOptionalPositiveInteger(
        url.searchParams.get("maxWidth") ??
          extractIncomingHeader(request, "x-webp-max-width"),
      );
      const maxHeight = parseOptionalPositiveInteger(
        url.searchParams.get("maxHeight") ??
          extractIncomingHeader(request, "x-webp-max-height"),
      );

      const converted = yield* convertImageBufferToWebp({
        inputBuffer,
        maxHeight,
        maxWidth,
        quality,
        requestId,
      });
      const compressionRatio =
        converted.inputBytes > 0
          ? converted.outputBytes / converted.inputBytes
          : 0;

      response.writeHead(200, {
        "content-type": "image/webp",
        "content-length": String(converted.buffer.length),
        "cache-control": "no-store",
        "x-request-id": requestId,
        "x-image-input-bytes": String(converted.inputBytes),
        "x-image-output-bytes": String(converted.outputBytes),
        "x-image-compression-ratio": compressionRatio.toFixed(4),
        "x-image-conversion-duration-ms": String(converted.durationMs),
        "x-webp-quality": String(converted.quality),
      });
      response.end(converted.buffer);
    }).pipe(
      Effect.catch((error) =>
        Effect.sync(() =>
          sendConversionError({
            error,
            fallback: "Image conversion failed",
            requestId,
            response,
          }),
        ),
      ),
    );
  });
}
