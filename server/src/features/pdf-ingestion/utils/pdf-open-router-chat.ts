import { Effect } from "effect";
import { attempt } from "~/features/core/utils/attempt";
import type { OpenRouterMessage } from "~/features/open-router/types";
import type { PdfIngestionOperationContext } from "./pdf-ingestion-logic-types";
import {
  createPdfOpenRouterChatModelConfig,
  normalizeOpenRouterMessageContent,
} from "./pdf-vision-model";

type PdfOpenRouterChatDeps = Pick<
  PdfIngestionOperationContext,
  "openRouter" | "openRouterHeaders"
>;

/** A stop ends this call at once, also inside work that a stop does not cut. */
export function openRouterChat(
  deps: PdfOpenRouterChatDeps,
  {
    model,
    messages,
    processingJobId,
    reasoning = false,
  }: {
    model: string;
    messages: OpenRouterMessage[];
    processingJobId: string;
    reasoning?: boolean;
  },
) {
  return Effect.interruptible(
    attempt(async (signal) => {
      const normalizedProcessingJobId = String(processingJobId ?? "").trim();
      if (!normalizedProcessingJobId) {
        throw new Error("PDF OpenRouter calls require a processing job ID");
      }

      const response = await deps.openRouter.chat({
        model: createPdfOpenRouterChatModelConfig(model),
        messages,
        reasoning,
        billingContext: {
          billingScope: "content_entity_processing",
          processingJobId: normalizedProcessingJobId,
        },
        headers: deps.openRouterHeaders,
        signal,
      });

      return {
        content: normalizeOpenRouterMessageContent(response.content),
        usage: {
          prompt_tokens: response.usage?.prompt_tokens ?? 0,
          completion_tokens: response.usage?.completion_tokens ?? 0,
          total_tokens: response.usage?.total_tokens ?? 0,
        },
      };
    }),
  );
}
