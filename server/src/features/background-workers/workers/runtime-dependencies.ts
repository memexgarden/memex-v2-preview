import { getEnv } from "../../core/utils/env";
import { backendLogger } from "../../core/live/backend-logger";
import type { BackendSentryServiceInterface } from "../../error-handling/types";
import { ImageRenderLogic } from "../../images/logic/image-render-logic";
import { ImageRenderSourceService } from "../../images/services/image-render-source-service";
import { StorageQuotaLogic } from "../../storage-quota/logic/storage-quota-logic";
import { StorageQuotaStorage } from "../../storage-quota/storage/storage-quota-storage";
import type { StorageQuotaRequest } from "../../storage-quota/types";
import type { CaptureBackgroundWorkerException } from "../types";

/**
 * Composes what the runtime itself uses. The Sentry service, the quota Logic
 * and the transcription handler load on their first use, so a runtime that
 * does not need them starts without them.
 */
export function createBackgroundWorkersRuntimeDependencies() {
  let processSentryService: BackendSentryServiceInterface | undefined;
  let quotaLogic: StorageQuotaLogic | undefined;

  const captureException: CaptureBackgroundWorkerException = async (
    error,
    options,
  ) => {
    try {
      const { BackendSentryService } =
        await import("../../error-handling/services/backend-sentry-service.js");
      processSentryService ??= new BackendSentryService({
        dsn: getEnv("SENTRY_DSN"),
        isEnabled: () =>
          Boolean(getEnv("SENTRY_DSN")) && process.env.NODE_ENV !== "test",
        getEnvironment: () => process.env.NODE_ENV || "production",
      });
      processSentryService.captureException(error, options);
    } catch (captureError) {
      backendLogger.warn(
        "[background-workers] failed to capture process error in Sentry",
        { error: captureError },
      );
    }
  };

  async function loadTranscriptionHandler() {
    if (process.env.MEMEX_MEDIA_TRANSCRIPTION_ENABLED === "false") return null;
    const { createTranscriptionRequestHandler, ensureFfmpegAvailable } =
      await import("../../media-transcription/workers/server.mjs");
    await ensureFfmpegAvailable();
    return createTranscriptionRequestHandler({
      reportRequestError: ({ error, requestId }) =>
        captureException(error, {
          context: "background-workers.media-transcription",
          extras: { requestId },
        }),
    });
  }

  function createImageRenderLogic() {
    return new ImageRenderLogic({
      source: new ImageRenderSourceService({ fetch }),
    });
  }

  async function executeStorageQuota(request: StorageQuotaRequest) {
    if (!quotaLogic) {
      const { createWorkerDatabaseClient } = await import("./dependencies.js");
      quotaLogic ??= new StorageQuotaLogic({
        storage: {
          storageQuota: new StorageQuotaStorage({
            db: createWorkerDatabaseClient(),
          }),
        },
      });
    }
    return quotaLogic.execute(request);
  }

  return {
    captureException,
    loadTranscriptionHandler,
    createImageRenderLogic,
    executeStorageQuota,
  };
}

export type BackgroundWorkersRuntimeDependencies = ReturnType<
  typeof createBackgroundWorkersRuntimeDependencies
>;
