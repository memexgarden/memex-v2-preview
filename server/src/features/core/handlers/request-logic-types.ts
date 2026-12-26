import type { Effect } from "effect";
import type {
  AgentActionsLogicInterface,
  AgentRuntimeActionsLogicInterface,
  SavedContentByUrlLogicInterface,
} from "../../agent-actions/types";
import type {
  AuthLogicInterface,
  OffscreenOAuthDocumentLogicInterface,
} from "../../auth/types";
import type {
  AutoTaggingBackfillQueueLogicInterface,
  AutoTaggingLogicInterface,
  AutoTaggingRulesLogicInterface,
} from "../../auto-tagging/types";
import type { ContentEnrichmentLogicInterface } from "../../content-enrichment/types";
import type { ContentProcessingRecoveryLogicInterface } from "../../content-processing/types";
import type { EmojiDataProxyLogicInterface } from "../../emoji-data/types";
import type { FaviconFetcherLogicInterface } from "../../favicon-fetcher/types";
import type { PublicImageLogicInterface } from "../../images/types";
import type { McpServerLogicInterface } from "../../mcp-server/types";
import type { SearchNamedEntityFilterOptionsLogicInterface } from "../../named-entities/types";
import type {
  GetAgentReferenceContextLogicInterface,
  PageInteractionsLogicInterface,
} from "../../page-interactions/types";
import type { CurrentUserSettingsLogicInterface } from "../../settings/types";
import type {
  ClaimSharedResourceInviteLogicInterface,
  SharingLogicInterface,
} from "../../sharing/types";
import type { FunctionHandlerDeps } from "./types";

/**
 * Makes a Logic for one request. The handler passes the deps that it received,
 * so a nested call as another user gets a Logic of that user. No instance is
 * kept between calls.
 */
type RequestLogicWorkflow<RequestLogic> = {
  createLogic(deps: FunctionHandlerDeps): Promise<RequestLogic>;
};

/** The Logic classes that take the dependencies of the request they serve. */
export type RequestLogicWorkflows = {
  agentActionsWorkflow: RequestLogicWorkflow<AgentActionsLogicInterface>;
  agentReferenceContextWorkflow: RequestLogicWorkflow<GetAgentReferenceContextLogicInterface>;
  agentRuntimeActionsWorkflow: RequestLogicWorkflow<AgentRuntimeActionsLogicInterface>;
  authWorkflow: RequestLogicWorkflow<AuthLogicInterface>;
  autoTaggingRulesWorkflow: RequestLogicWorkflow<AutoTaggingRulesLogicInterface>;
  autoTaggingWorkflow: RequestLogicWorkflow<AutoTaggingLogicInterface> & {
    createBackfillQueueLogic: (
      deps: FunctionHandlerDeps,
    ) => Effect.Effect<AutoTaggingBackfillQueueLogicInterface, unknown>;
  };
  contentEnrichmentRequestWorkflow: RequestLogicWorkflow<ContentEnrichmentLogicInterface>;
  contentProcessingRecoveryWorkflow: RequestLogicWorkflow<ContentProcessingRecoveryLogicInterface>;
  contentNoteWorkflow: RequestLogicWorkflow<PageInteractionsLogicInterface>;
  currentUserSettingsWorkflow: RequestLogicWorkflow<CurrentUserSettingsLogicInterface>;
  emojiDataWorkflow: RequestLogicWorkflow<EmojiDataProxyLogicInterface>;
  faviconWorkflow: RequestLogicWorkflow<FaviconFetcherLogicInterface>;
  mcpServerWorkflow: RequestLogicWorkflow<McpServerLogicInterface>;
  namedEntityFilterOptionsWorkflow: RequestLogicWorkflow<SearchNamedEntityFilterOptionsLogicInterface>;
  offscreenOAuthWorkflow: RequestLogicWorkflow<OffscreenOAuthDocumentLogicInterface>;
  publicImageWorkflow: RequestLogicWorkflow<PublicImageLogicInterface>;
  savedContentByUrlWorkflow: RequestLogicWorkflow<SavedContentByUrlLogicInterface>;
  sharedInviteClaimWorkflow: RequestLogicWorkflow<ClaimSharedResourceInviteLogicInterface>;
  sharingWorkflow: RequestLogicWorkflow<SharingLogicInterface>;
};
