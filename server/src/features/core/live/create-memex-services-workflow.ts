import type { ContentApiWorkflow } from "~/features/content-api/types";
import { MemexServicesLogic } from "~/features/memex-services/logic/memex-services-logic";
import { requestOpenRouterEmbeddings } from "~/features/open-router/utils/embedding-request";
import { forwardOpenRouterRequest } from "~/features/open-router/utils/forward-request";
import { getEnv } from "~/features/core/utils/env";
import type {
  BackendLogicDeps,
  ContentBillingWorkflow,
} from "../handlers/types";

export function createMemexServicesWorkflow({
  storage,
  contentBillingWorkflow,
  getContentApiWorkflow,
  selfHosted,
}: {
  storage: Pick<BackendLogicDeps["storage"], "memexServices">;
  contentBillingWorkflow: Pick<
    ContentBillingWorkflow,
    "chargeUsageBalance" | "getTotalRemainingUsageBalanceMicros"
  >;
  getContentApiWorkflow: () => Pick<ContentApiWorkflow, "fetchSocialContent">;
  selfHosted: boolean;
}): MemexServicesLogic {
  const apiKey = getEnv("OPENROUTER_API_KEY") || getEnv("OPEN_ROUTER_API_KEY");
  return new MemexServicesLogic({
    selfHosted,
    storage: { memexServices: storage.memexServices },
    contentBillingWorkflow,
    requestEmbeddings: (input) =>
      requestOpenRouterEmbeddings({
        apiKey,
        input,
      }),
    requestOpenRouter: (path, body) =>
      forwardOpenRouterRequest({
        apiKey,
        path,
        body,
      }),
    fetchContent: (userId, url) =>
      getContentApiWorkflow().fetchSocialContent.executeEffect({
        userId,
        url,
      }),
  });
}
