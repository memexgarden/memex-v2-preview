import { Effect } from "effect";
import type { BackgroundServicesDeps, BackgroundServices } from "./types";
import { TestPageInteractionsServices } from "@/features/page-interactions/services/test-service";
import { TestCloudFunctionsService } from "@/features/cloud-functions/services/test-cloud-functions-service";
import { AuthService } from "@/features/auth/services/auth-service";
import { setupSharedTestServices } from "../shared/test-shared-services";
import { TestTwitterService } from "@/features/twitter/services/test-service";
import { InMemoryErrorHandlingService } from "@/features/error-handling/services/in-memory-error-handling-service";
import { TestPermissionsService } from "@/features/permissions/services/test-service";
import { ContentProcessingRealtimeService } from "@/features/page-interactions/services/content-processing-realtime-service";
import { ContentChangesRealtimeService } from "@/features/page-interactions/services/content-changes-realtime-service";
import { createAppRuntimeConfig } from "../../create-app-runtime-config";
import { AiRuntimeClientService } from "@/features/ai-runtime/services/ai-runtime-client-service";

interface TestBackgroundServices extends BackgroundServices {
  pageInteractions: TestPageInteractionsServices;
}

export function setupBackgroundTestServices(
  _deps: Omit<BackgroundServicesDeps, "getServices">,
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
  const cloudFunctions = new TestCloudFunctionsService();
  cloudFunctions.setMockResponse("get-featurebase-jwt-token", {
    featurebaseJwtToken: "test-featurebase-token",
  });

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
      override listConnectionsEffect() {
        return Effect.succeed([]);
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
