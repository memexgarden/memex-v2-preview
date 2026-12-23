import { backendLogger } from "../../core/live/backend-logger";
import { normalizeBackgroundWorkerProcessError } from "../utils/worker-process-error";
import type { CaptureBackgroundWorkerException } from "../types";

const PROCESS_ERROR_HANDLERS_INSTALLED = Symbol.for(
  "memex.backgroundWorkers.processErrorHandlersInstalled",
);

function getPromiseType(promise: unknown) {
  if (!promise || typeof promise !== "object") {
    return typeof promise;
  }

  return promise.constructor?.name ?? "object";
}

export function installBackgroundWorkerProcessErrorHandlers({
  processLike = process,
  captureException,
}: {
  processLike?: Pick<NodeJS.Process, "on">;
  captureException: CaptureBackgroundWorkerException;
}) {
  if (Reflect.get(processLike, PROCESS_ERROR_HANDLERS_INSTALLED)) {
    return false;
  }

  Object.defineProperty(processLike, PROCESS_ERROR_HANDLERS_INSTALLED, {
    value: true,
  });

  processLike.on("unhandledRejection", (reason, promise) => {
    const error = normalizeBackgroundWorkerProcessError(reason);
    backendLogger.error("[background-workers] unhandled promise rejection", {
      error,
    });
    void captureException(error, {
      context: "background-workers.unhandled-rejection",
      extras: {
        promiseType: getPromiseType(promise),
      },
    });
  });

  processLike.on("uncaughtExceptionMonitor", (error, origin) => {
    const normalizedError = normalizeBackgroundWorkerProcessError(error);
    backendLogger.error("[background-workers] uncaught exception monitor", {
      origin,
      error: normalizedError,
    });
    void captureException(normalizedError, {
      context: "background-workers.uncaught-exception",
      extras: {
        origin,
      },
    });
  });

  return true;
}
