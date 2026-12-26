import { ContentSummaryLogic } from "~/features/content-enrichment/logic/content-summary-logic";
import { runBoundaryEffect } from "../utils/boundary-effect";
import type { BackendLogicProps } from "../handlers/types";
import type { ContentSummaryWorkflow } from "../handlers/content-enrichment-workflow-types";

type ContentSummaryDeps = ConstructorParameters<typeof ContentSummaryLogic>[0];

export function createContentSummaryWorkflow({
  storage,
  services,
  aiBillingWorkflow,
  executeProviderRuntimeTask,
  recordSummaryAiConnectionUnavailable,
}: Pick<
  BackendLogicProps<"contentEnrichment" | "pageInteractions">,
  "storage"
> &
  Pick<
    ContentSummaryDeps,
    | "aiBillingWorkflow"
    | "executeProviderRuntimeTask"
    | "recordSummaryAiConnectionUnavailable"
    | "services"
  >): ContentSummaryWorkflow {
  const logic = new ContentSummaryLogic({
    storage,
    services,
    aiBillingWorkflow,
    executeProviderRuntimeTask,
    recordSummaryAiConnectionUnavailable,
    saveSummary: async ({ contentEntityId, summary }) => {
      await storage.pageInteractions.patchContentEntityMetadata({
        contentEntityId,
        patch: { summary },
      });
    },
  });
  return {
    enrichDefaultContentSummary: ({ signal, ...input }) =>
      runBoundaryEffect(logic.enrichDefaultContentSummary(input), { signal }),
    summarizeForIndexing: ({ signal, ...input }) =>
      runBoundaryEffect(logic.summarizeForIndexing(input), { signal }),
    summarizeForDiscovery: ({ signal, ...input }) =>
      runBoundaryEffect(logic.summarizeForDiscovery(input), { signal }),
  };
}
