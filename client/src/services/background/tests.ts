import type { BackgroundServicesDeps, BackgroundServices } from "./types";
import { TestPageInteractionsServices } from "@/features/page-interactions/services/test-service";
import { TestCloudFunctionsService } from "@/features/cloud-functions/services/test";
import { CloudFunctionsService } from "@/features/cloud-functions/services";
import { AuthService } from "@/features/auth/services";
import { authForDataClient } from "@/features/auth/services/memex-auth-client";
import { setupSharedTestServices } from "../shared/tests";
import { TestTwitterService } from "@/features/twitter/services/test-service";
import { InMemoryErrorHandlingService } from "@/features/error-handling/services/in-memory";
import { TestPermissionsService } from "@/features/permissions/services/test-service";
import { ContentProcessingRealtimeService } from "@/features/page-interactions/services/content-processing-realtime-service";
import { ContentChangesRealtimeService } from "@/features/page-interactions/services/content-changes-realtime-service";
import { createAppRuntimeConfig } from "../shared/runtime-config";
import { AiRuntimeClientService } from "@/features/ai-runtime/services";

interface TestBackgroundServices extends BackgroundServices {
  pageInteractions: TestPageInteractionsServices;
}

export interface SetupBackgroundTestServicesOptions {
  useRealCloudFunctions?: boolean;
}

export function setupBackgroundTestServices(
  _deps: Omit<BackgroundServicesDeps, "getServices">,
  options: SetupBackgroundTestServicesOptions = {},
): TestBackgroundServices {
  const deps: BackgroundServicesDeps = {
    ..._deps,
    getServices: () => services,
  };

  const runtimeConfig = createAppRuntimeConfig();
  const sharedServices = setupSharedTestServices({
    ...deps,
    runtimeConfig,
  });
  const cloudFunctions = options.useRealCloudFunctions
    ? new CloudFunctionsService({
        ...deps,
        getAuthClient: () => authForDataClient(deps.db),
      })
    : new TestCloudFunctionsService();

  if (cloudFunctions instanceof TestCloudFunctionsService) {
    cloudFunctions.setMockResponse("get-featurebase-jwt-token", {
      featurebaseJwtToken: "test-featurebase-token",
    });
  }

  const errorHandling = new InMemoryErrorHandlingService();
  const services: TestBackgroundServices = {
    ...sharedServices,
    pageInteractions: new TestPageInteractionsServices(),
    contentProcessingRealtime: new ContentProcessingRealtimeService(deps),
    contentChangesRealtime: new ContentChangesRealtimeService(deps),
    errorHandling,
    cloudFunctions,
    auth: new AuthService(deps),
    twitter: new TestTwitterService(),
    permissions: new TestPermissionsService(),
    aiRuntime: new (class extends AiRuntimeClientService {
      async listConnections() {
        return [];
      }
    })({
      getAccessToken: async () => {
        const session = await services.auth.refreshIdToken();
        return session.accessToken;
      },
    }),
  };

  return services;
}
