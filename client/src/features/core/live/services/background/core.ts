import { PageInteractionsService } from "@/features/page-interactions/services/page-interactions-service";
import { CloudFunctionsService } from "@/features/cloud-functions/services/cloud-functions-service";
import { AuthService } from "@/features/auth/services/auth-service";
import { authForDataClient } from "@/features/auth/utils/data-client-auth";
import { TwitterService } from "@/features/twitter/services/twitter-service";
import type { BackgroundServices, BackgroundServicesDeps } from "./types";
import { setupSharedServices } from "../shared";
import type { ErrorHandlingServiceInterface } from "@/features/error-handling/services/types";
import { PermissionsService } from "@/features/permissions/services/permissions-service";
import { ContentProcessingRealtimeService } from "@/features/page-interactions/services/content-processing-realtime-service";
import { ContentChangesRealtimeService } from "@/features/page-interactions/services/content-changes-realtime-service";
import { createAiRuntimeClient } from "@/features/core/live/create-ai-runtime-client";
import { createAppRuntimeConfig } from "../../create-app-runtime-config";

/**
 * Background services without a default error handler, so a runtime that
 * passes its own (for example a bridge-backed one) never bundles Sentry.
 */
export function setupBackgroundServicesCore({
  errorHandling,
  ..._deps
}: Omit<BackgroundServicesDeps, "getServices"> & {
  errorHandling: ErrorHandlingServiceInterface;
}): BackgroundServices {
  const deps: BackgroundServicesDeps = {
    ..._deps,
    getServices: () => services,
  };

  const runtimeConfig = createAppRuntimeConfig();
  const sharedServices = setupSharedServices({
    ...deps,
    runtimeConfig,
  });
  const auth = new AuthService(deps);

  const services: BackgroundServices = {
    ...sharedServices,
    pageInteractions: new PageInteractionsService({
      webExtAPIs: deps.webExtAPIs,
      contentScriptRpcClient: deps.contentScriptRpcClient,
      logger: sharedServices.logger,
    }),
    contentProcessingRealtime: new ContentProcessingRealtimeService(deps),
    contentChangesRealtime: new ContentChangesRealtimeService(deps),
    errorHandling,
    cloudFunctions: new CloudFunctionsService({
      ...deps,
      getAuthClient: () => authForDataClient(deps.db),
    }),
    auth,
    twitter: new TwitterService(deps),
    permissions: new PermissionsService(deps),
    aiRuntime: createAiRuntimeClient({
      getAccessToken: async () => {
        const session = await auth.refreshIdToken();
        return session.accessToken;
      },
      refreshAccessToken: async () => {
        return auth.refreshAccessToken();
      },
      fetch: _deps.fetch,
      runtimeConfig,
    }),
  };

  return services;
}
