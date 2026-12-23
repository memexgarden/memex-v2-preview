import { resolveMemexApiUrl } from "@app/common/features/core/utils/public-endpoints";
import type { RuntimeConfig } from "@app/common/features/core/utils/runtime-config";
import { AiRuntimeClientService } from "@/features/ai-runtime/services/ai-runtime-client-service";
import type { AiRuntimeServiceInterface } from "@/features/ai-runtime/services/types";
import { isEmulator } from "@/features/core/utils/env";

const DEFAULT_LOCAL_PROVIDER_RUNTIME_URL = "http://127.0.0.1:18084";

export function createAiRuntimeClient(params: {
  getAccessToken: () => Promise<string | undefined>;
  refreshAccessToken?: () => Promise<string | undefined>;
  fetch?: typeof fetch;
  baseUrl?: string;
  runtimeConfig: RuntimeConfig;
}): AiRuntimeServiceInterface {
  const configuredBaseUrl =
    params.baseUrl ??
    resolveMemexApiUrl(params.runtimeConfig.publicOrigin, "provider");
  const baseUrl =
    configuredBaseUrl?.trim() ||
    (isEmulator(params.runtimeConfig)
      ? DEFAULT_LOCAL_PROVIDER_RUNTIME_URL
      : undefined);

  return new AiRuntimeClientService({
    baseUrl: baseUrl?.trim() || undefined,
    getAccessToken: params.getAccessToken,
    refreshAccessToken: params.refreshAccessToken,
    fetch: params.fetch,
  });
}
