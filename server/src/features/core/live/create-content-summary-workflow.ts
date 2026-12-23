import { ContentSummaryLogic } from "~/features/content-enrichment/logic/content-summary-logic";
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
  return new ContentSummaryLogic({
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
}
