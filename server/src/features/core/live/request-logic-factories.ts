import { Effect } from "effect";
import { attempt } from "../utils/attempt";
import type { FunctionHandlerDeps } from "../handlers/types";
import { runBoundaryEffect } from "../utils/boundary-effect";

// Each factory loads its Logic on the first request that needs it, because the
// functions process and the workers load the whole workflow catalog at start.
// The function bundler follows each factory to find what the Logic uses.

export function createAgentActionsRequestLogic(): FunctionHandlerDeps["agentActionsWorkflow"] {
  return {
    createLogic: async (deps) => {
      const { AgentActionsLogic } =
        await import("~/features/agent-actions/logic/agent-actions-logic");
      return new AgentActionsLogic(deps);
    },
  };
}

export function createAgentRuntimeActionsRequestLogic(): FunctionHandlerDeps["agentRuntimeActionsWorkflow"] {
  return {
    createLogic: async (deps) => {
      const { AgentRuntimeActionsLogic } =
        await import("~/features/agent-actions/logic/agent-runtime-actions-logic");
      return new AgentRuntimeActionsLogic(deps);
    },
  };
}

export function createAgentReferenceContextRequestLogic(): FunctionHandlerDeps["agentReferenceContextWorkflow"] {
  return {
    createLogic: async (deps) => {
      const { GetAgentReferenceContextLogic } =
        await import("~/features/page-interactions/logic/get-agent-reference-context-logic");
      return new GetAgentReferenceContextLogic(deps);
    },
  };
}

export function createAuthRequestLogic(): FunctionHandlerDeps["authWorkflow"] {
  return {
    createLogic: async (deps) => {
      const [{ AuthLogic }, { resolvePublicSharedInvite }] = await Promise.all([
        import("~/features/auth/logic/auth-logic"),
        import("~/features/sharing/utils/sharing-utils"),
      ]);
      return new AuthLogic({
        requestDeps: deps,
        resolvePublicSharedInvite: (params) =>
          runBoundaryEffect(resolvePublicSharedInvite(params)),
      });
    },
  };
}

export function createAutoTaggingRequestLogic(): FunctionHandlerDeps["autoTaggingWorkflow"] {
  return {
    createLogic: async ({ aiRuntimeWorkflow, storage }) => {
      const [{ AutoTaggingLogic }, { ProviderRuntimeAutoTaggingLogic }] =
        await Promise.all([
          import("~/features/auto-tagging/logic/auto-tagging-logic"),
          import("~/features/auto-tagging/logic/provider-runtime-auto-tagging-logic"),
        ]);
      return new AutoTaggingLogic({
        storage: storage.autoTagging,
        contentBodies: storage.contentBodies,
        getAiServiceForUser: (userId) =>
          new ProviderRuntimeAutoTaggingLogic({ aiRuntimeWorkflow, userId }),
        billingStorage: storage,
      });
    },
    createBackfillQueueLogic: (deps) =>
      attempt(
        () =>
          import("~/features/auto-tagging/logic/auto-tagging-backfill-queue-logic"),
      ).pipe(
        Effect.map(
          ({ AutoTaggingBackfillQueueLogic }) =>
            new AutoTaggingBackfillQueueLogic(deps),
        ),
      ),
  };
}

export function createAutoTaggingRulesRequestLogic(): FunctionHandlerDeps["autoTaggingRulesWorkflow"] {
  return {
    createLogic: async (deps) => {
      const { AutoTaggingRulesLogic } =
        await import("~/features/auto-tagging/logic/auto-tagging-rules-logic");
      return new AutoTaggingRulesLogic(deps);
    },
  };
}

export function createContentEnrichmentRequestLogic(): FunctionHandlerDeps["contentEnrichmentRequestWorkflow"] {
  return {
    createLogic: async (deps) => {
      const { ContentEnrichmentLogic } =
        await import("~/features/content-enrichment/logic/content-enrichment-logic");
      return new ContentEnrichmentLogic(deps);
    },
  };
}

export function createContentProcessingRecoveryRequestLogic(): FunctionHandlerDeps["contentProcessingRecoveryWorkflow"] {
  return {
    createLogic: async (deps) => {
      const { createContentProcessingRecoveryLogic } =
        await import("./create-content-processing-recovery");
      return createContentProcessingRecoveryLogic(deps);
    },
  };
}

export function createContentNoteRequestLogic(): FunctionHandlerDeps["contentNoteWorkflow"] {
  return {
    createLogic: async (deps) => {
      const { PageInteractionsLogic } =
        await import("~/features/page-interactions/logic/page-interactions-logic");
      return new PageInteractionsLogic(deps);
    },
  };
}

export function createCurrentUserSettingsRequestLogic(): FunctionHandlerDeps["currentUserSettingsWorkflow"] {
  return {
    createLogic: async ({ storage, services, mcpRuntimeWorkflow }) => {
      const { CurrentUserSettingsLogic } =
        await import("~/features/settings/logic/current-user-settings-logic");
      return new CurrentUserSettingsLogic({
        storage,
        services,
        mcpRuntimeWorkflow,
      });
    },
  };
}

export function createEmojiDataRequestLogic(): FunctionHandlerDeps["emojiDataWorkflow"] {
  return {
    createLogic: async ({ services }) => {
      const { EmojiDataProxyLogic } =
        await import("~/features/emoji-data/logic/emoji-data-proxy-logic");
      return new EmojiDataProxyLogic({ emojiData: services.emojiData });
    },
  };
}

export function createFaviconRequestLogic(): FunctionHandlerDeps["faviconWorkflow"] {
  return {
    createLogic: async ({ storage, services }) => {
      const { FaviconFetcherLogic } =
        await import("~/features/favicon-fetcher/logic/favicon-fetcher-logic");
      return new FaviconFetcherLogic({
        storage: storage.faviconFetcher,
        discovery: services.faviconDiscovery,
        logger: services.logger,
      });
    },
  };
}

export function createMcpServerRequestLogic(): FunctionHandlerDeps["mcpServerWorkflow"] {
  return {
    createLogic: async (deps) => {
      const { McpServerLogic } =
        await import("~/features/mcp-server/logic/mcp-server-logic");
      return new McpServerLogic(deps);
    },
  };
}

export function createNamedEntityFilterOptionsRequestLogic(): FunctionHandlerDeps["namedEntityFilterOptionsWorkflow"] {
  return {
    createLogic: async ({ storage }) => {
      const { SearchNamedEntityFilterOptionsLogic } =
        await import("~/features/named-entities/logic/search-named-entity-filter-options-logic");
      return new SearchNamedEntityFilterOptionsLogic({
        namedEntities: storage.namedEntities,
        qdrantNamedEntities: storage.namedEntitiesQdrant,
      });
    },
  };
}

export function createOffscreenOAuthRequestLogic(): FunctionHandlerDeps["offscreenOAuthWorkflow"] {
  return {
    createLogic: async () => {
      const { OffscreenOAuthDocumentLogic } =
        await import("~/features/auth/logic/offscreen-oauth-document-logic");
      return new OffscreenOAuthDocumentLogic();
    },
  };
}

export function createPublicImageRequestLogic(): FunctionHandlerDeps["publicImageWorkflow"] {
  return {
    createLogic: async (deps) => {
      const { PublicImageLogic } =
        await import("~/features/images/logic/public-image-logic");
      return new PublicImageLogic(deps);
    },
  };
}

export function createSavedContentByUrlRequestLogic(): FunctionHandlerDeps["savedContentByUrlWorkflow"] {
  return {
    createLogic: async (deps) => {
      const [{ SavedContentByUrlLogic }, { asRecord, invokeRead }] =
        await Promise.all([
          import("~/features/agent-actions/logic/saved-content-by-url-logic"),
          import("~/features/agent-actions/utils/action-input"),
        ]);
      return new SavedContentByUrlLogic({
        storage: { search: deps.storage.search },
        readReferenceContext: (contentId) =>
          invokeRead({
            deps,
            name: "get-agent-reference-context",
            input: { contentIds: [contentId] },
          }).pipe(Effect.map(asRecord)),
      });
    },
  };
}

export function createSharedInviteClaimRequestLogic(): FunctionHandlerDeps["sharedInviteClaimWorkflow"] {
  return {
    createLogic: async (deps) => {
      const { ClaimSharedResourceInviteLogic } =
        await import("~/features/sharing/logic/claim-shared-resource-invite-logic");
      return new ClaimSharedResourceInviteLogic(deps);
    },
  };
}

export function createSharingRequestLogic(): FunctionHandlerDeps["sharingWorkflow"] {
  return {
    createLogic: async (deps) => {
      const { SharingLogic } =
        await import("~/features/sharing/logic/sharing-logic");
      return new SharingLogic(deps);
    },
  };
}
