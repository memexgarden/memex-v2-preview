import type { Effect } from "effect";
import type { ContentBillingWorkflow as ContentBillingMethods } from "../../entitlements/types";
import type {
  McpOAuthClientSource,
  McpRequestAuthOperations,
} from "../../mcp-server/types";
import type { FunctionHandlerDeps } from "./types";
import type {
  DiscoverMemexActionsInput,
  MemexActionCard,
  ExecuteMemexActionInput,
  ExecuteMemexActionOutput,
} from "@app/common/features/agent-actions/types";
import type { SharedLibraryEntryLinkOperations } from "../../sharing/types";
import type { FeatureFlagOperations } from "../../feature-flags/types";
import type { SearchContentApiLogicInterface } from "../../search/logic/types";

type Tail<T extends unknown[]> = T extends [unknown, ...infer Rest]
  ? Rest
  : never;

export type McpRuntimeWorkflow = {
  touchXSyncActivity: (userId: string) => Promise<void>;
  chargeUsageBalance: ContentBillingMethods["chargeUsageBalance"];
  discoverActions: (
    input: Pick<DiscoverMemexActionsInput, "request" | "maxActions">,
  ) => MemexActionCard[];
  appOrigin: string;
  shareLinkOrigin: string;
  listActiveClientSourcesForUser(
    userId: string,
  ): Effect.Effect<McpOAuthClientSource[], unknown>;
  ensureSharedLibraryEntryLink: SharedLibraryEntryLinkOperations["ensureSharedLibraryEntryLink"];
  executeAction: (
    input: ExecuteMemexActionInput,
    deps: FunctionHandlerDeps,
  ) => Promise<ExecuteMemexActionOutput>;
  /** True when a caller that disconnects may release the action. */
  isReadAction: (actionId: string) => boolean;
  isFeatureEnabledForUser: FeatureFlagOperations["isFeatureEnabledForUser"];
  listSharedLibraryEntryLinks: SharedLibraryEntryLinkOperations["listSharedLibraryEntryLinks"];
  resolveServerVerifiedRequestUser: McpRequestAuthOperations["resolveServerVerifiedRequestUser"];
  searchContentApi: SearchContentApiLogicInterface["execute"];
  updateSharedLibraryEntryLinkPermission: SharedLibraryEntryLinkOperations["updateSharedLibraryEntryLinkPermission"];
};
