import { backendLogger } from "../../core/live/backend-logger";
import { ImageRenderError } from "../../images/utils/image-render-error";
import { serializeBackgroundWorkerError } from "../utils/worker-process-error";
import type { BackgroundWorkersRuntimeDependencies } from "./runtime-dependencies";
import {
  isAuthorizedBearer,
  readJsonBody,
  sendJson,
  type BackgroundWorkerRequest,
} from "./runtime-helpers";

type ImageRenderLogic = ReturnType<
  BackgroundWorkersRuntimeDependencies["createImageRenderLogic"]
>;

export async function handleImageRenderRequest(
  { request, response, requestId }: BackgroundWorkerRequest,
  deps: Pick<BackgroundWorkersRuntimeDependencies, "captureException"> & {
    imageRenderLogic: Pick<ImageRenderLogic, "render">;
  },
) {
  const expectedToken = process.env.MEMEX_STORAGE_WORKER_TOKEN?.trim() ?? "";
  if (!isAuthorizedBearer(request, expectedToken)) {
    backendLogger.warn(
      "[background-workers] unauthorized image render request",
      {
        requestId,
      },
    );
    sendJson(
      response,
      401,
      { error: "Unauthorized" },
      { "x-request-id": requestId },
    );
    return;
  }

  let payload: unknown;
  try {
    payload = await readJsonBody(request);
  } catch (error) {
    sendJson(
      response,
      400,
      {
        error: error instanceof Error ? error.message : String(error),
      },
      { "x-request-id": requestId },
    );
    return;
  }

  const controller = new AbortController();
  response.on("close", () => {
    if (!response.writableFinished) {
      controller.abort();
    }
  });

  try {
    const result = await deps.imageRenderLogic.render(payload, {
      signal: controller.signal,
    });
    if (response.writableEnded || response.destroyed) {
      return;
    }
    if (result.kind === "not-modified") {
      response.writeHead(304, {
        etag: result.etag,
        ...(result.vary ? { vary: result.vary } : {}),
        ...(result.lastModified
          ? { "last-modified": result.lastModified }
          : {}),
        "x-request-id": requestId,
      });
      response.end();
      return;
    }
    response.writeHead(200, {
      "content-type": result.contentType,
      "content-length": String(result.bytes.byteLength),
      etag: result.etag,
      ...(result.vary ? { vary: result.vary } : {}),
      ...(result.lastModified ? { "last-modified": result.lastModified } : {}),
      "x-request-id": requestId,
    });
    response.end(result.bytes);
  } catch (error) {
    if (response.headersSent || response.destroyed) {
      response.destroy();
      return;
    }
    if (error instanceof ImageRenderError) {
      if (error.httpStatus === 499) {
        response.destroy();
        return;
      }
      sendJson(
        response,
        error.httpStatus,
        {
          error: error.message,
          code: error.code,
        },
        { "x-request-id": requestId },
      );
      return;
    }
    const { normalizedError, errorBody } =
      serializeBackgroundWorkerError(error);
    backendLogger.error("[background-workers] image render failed", {
      requestId,
      error: normalizedError,
    });
    void deps.captureException(normalizedError, {
      context: "background-workers.image-render",
      extras: {
        requestId: String(requestId),
      },
    });
    sendJson(
      response,
      500,
      {
        error: errorBody.message,
        code: "ImageProcessingError",
      },
      { "x-request-id": requestId },
    );
  }
}
