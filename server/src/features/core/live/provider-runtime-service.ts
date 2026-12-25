import { ProviderRuntimeService } from "@app/common/features/ai-runtime/services/provider-runtime-service";
import { captureBackendSentryException } from "~/features/core/errors/process-error-handler";
import { backendLogger } from "./backend-logger";
import { getEnv, isEmulator } from "~/features/core/utils/env";

const DEFAULT_LOCAL_PROVIDER_RUNTIME_URL = "http://127.0.0.1:18084";

export function createProviderRuntimeService() {
  if (getEnv("MEMEX_PROVIDER_RUNTIME_ENABLED") === "false") {
    return undefined;
  }
  return new ProviderRuntimeService({
    serviceUrl:
      getEnv("PROVIDER_RUNTIME_URL") ||
      (isEmulator() ? DEFAULT_LOCAL_PROVIDER_RUNTIME_URL : ""),
    internalToken: getEnv("PROVIDER_RUNTIME_INTERNAL_TOKEN"),
    reportCancelFailure: (error, { userId, executionId }) => {
      backendLogger.error("[provider-runtime] cancel_failed", {
        userId,
        executionId,
        ...error.details,
      });
      void captureBackendSentryException(error, {
        context: "ai-runtime.cancel-execution",
        extras: { userId, executionId },
      });
    },
  });
}
