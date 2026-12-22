import type { YoutubeContentEntity } from "@app/common/features/page-interactions/types";
import type { YoutubeTranscriptDataLogic } from "~/features/youtube/logic/youtube-transcript-data-logic";
import type { ContentBillingWorkflow as ContentBillingMethods } from "../../entitlements/types";
import type { McpOAuthClientSource } from "../../mcp-server/types";
import type { FunctionHandlerDeps } from "./types";

type Tail<T extends unknown[]> = T extends [unknown, ...infer Rest]
  ? Rest
  : never;

export type McpRuntimeWorkflow = {
  touchXSyncActivity: (userId: string) => Promise<void>;
  chargeUsageBalance: ContentBillingMethods["chargeUsageBalance"];
  discoverActions: (
    input: Pick<
      import("@app/common/features/agent-actions").DiscoverMemexActionsInput,
      "request" | "maxActions"
    >,
  ) => import("@app/common/features/agent-actions").MemexActionCard[];
  appOrigin: string;
  shareLinkOrigin: string;
  listActiveClientSourcesForUser(
    userId: string,
  ): Promise<McpOAuthClientSource[]>;
  ensureSharedLibraryEntryLink: typeof import("../../sharing/handlers/ensure-shared-library-entry-link").ensureSharedLibraryEntryLink;
  executeAction: (
    input: import("@app/common/features/agent-actions").ExecuteMemexActionInput,
    deps: FunctionHandlerDeps,
  ) => Promise<
    import("@app/common/features/agent-actions").ExecuteMemexActionOutput
  >;
  getFormattedYoutubeTranscript: (
    deps: FunctionHandlerDeps,
    ...params: Tail<
      Parameters<YoutubeTranscriptDataLogic["getFormattedYoutubeTranscript"]>
    >
  ) => ReturnType<YoutubeTranscriptDataLogic["getFormattedYoutubeTranscript"]>;
  getYoutubeTranscriptData: (
    deps: FunctionHandlerDeps,
    youtubeId: string,
    language?: string,
  ) => Promise<YoutubeContentEntity>;
  isFeatureEnabledForUser: typeof import("../../feature-flags/logic/feature-flags-logic").isFeatureEnabledForUser;
  listSharedLibraryEntryLinks: typeof import("../../sharing/handlers/list-shared-library-entry-links").listSharedLibraryEntryLinks;
  searchContentApi: import("../../search/logic/search-content-api-logic").SearchContentApiLogic["execute"];
  updateSharedLibraryEntryLinkPermission: typeof import("../../sharing/handlers/update-shared-library-entry-link-permission").updateSharedLibraryEntryLinkPermission;
};
