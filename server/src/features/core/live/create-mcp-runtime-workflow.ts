import { runBoundaryEffect } from "../utils/boundary-effect";
import { AgentActionDiscoveryLogic } from "~/features/agent-actions/logic/agent-action-discovery-logic";
import { isAgentReadAction } from "~/features/agent-actions/utils/agent-read-actions";
import { runAgentAction } from "./run-agent-action";
import { McpClientSourcesLogic } from "~/features/mcp-server/logic/mcp-client-sources-logic";
import { resolveAuthenticatedRequestUser } from "~/features/mcp-server/utils/oauth";
import { ensureSharedLibraryEntryLink } from "~/features/sharing/handlers/ensure-shared-library-entry-link";
import { listSharedLibraryEntryLinks } from "~/features/sharing/handlers/list-shared-library-entry-links";
import { updateSharedLibraryEntryLinkPermission } from "~/features/sharing/handlers/update-shared-library-entry-link-permission";
import { createYoutubeTranscriptDataLogic } from "./create-youtube-transcript-data";
import { getMemexWebAppOrigin } from "~/features/core/utils/web-app-origin";
import { FeatureFlagsLogic } from "~/features/feature-flags/logic/feature-flags-logic";
import { memoizeSyncFactory } from "~/features/core/utils/lazy";
import type { ContentBillingLogic } from "~/features/entitlements/logic/content-billing-logic";
import type { BackendLogicProps } from "../handlers/types";
import type { McpRuntimeWorkflow } from "../handlers/mcp-runtime-workflow-types";

const getMcpAppOrigin = memoizeSyncFactory(getMemexWebAppOrigin);

export function createMcpRuntimeWorkflow({
  storage,
  contentBilling,
  searchContentApi,
}: Pick<BackendLogicProps<"mcpServer" | "xSync">, "storage"> &
  Pick<McpRuntimeWorkflow, "searchContentApi"> & {
    contentBilling: Pick<ContentBillingLogic, "chargeUsageBalance">;
  }): McpRuntimeWorkflow {
  const mcpClientSources = new McpClientSourcesLogic({
    storage: { mcpServer: storage.mcpServer },
    services: {},
  });
  const agentActionDiscoveryLogic = new AgentActionDiscoveryLogic({});

  return {
    touchXSyncActivity: (userId) =>
      runBoundaryEffect(
        storage.xSync.touchActivity({ userId, memexUse: true }),
      ),
    chargeUsageBalance: (params) => contentBilling.chargeUsageBalance(params),
    discoverActions: (input) => agentActionDiscoveryLogic.discover(input),
    appOrigin: getMcpAppOrigin(),
    shareLinkOrigin: getMcpAppOrigin(),
    ensureSharedLibraryEntryLink,
    executeAction: runAgentAction,
    getFormattedYoutubeTranscript: (deps, youtubeId, options) =>
      createYoutubeTranscriptDataLogic(deps).getFormattedYoutubeTranscript(
        deps.userId,
        youtubeId,
        options,
      ),
    getYoutubeTranscriptData: (deps, youtubeId, language) =>
      createYoutubeTranscriptDataLogic(deps).getYoutubeTranscriptData(
        deps.userId,
        youtubeId,
        language,
      ),
    isFeatureEnabledForUser: (deps, userId, flagId) =>
      new FeatureFlagsLogic(deps).isFeatureEnabledForUser(userId, flagId),
    isReadAction: isAgentReadAction,
    listActiveClientSourcesForUser: (userId) =>
      mcpClientSources.listActiveClientSourcesForUser(userId),
    listSharedLibraryEntryLinks,
    resolveServerVerifiedRequestUser: ({ request, deps }) =>
      resolveAuthenticatedRequestUser({
        request,
        deps,
        requireServerVerifiedAuth: true,
      }),
    searchContentApi,
    updateSharedLibraryEntryLinkPermission,
  };
}
