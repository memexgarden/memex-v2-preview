import type { OpenRouterBillingContext } from "../../open-router/types";

export function getContentProcessingBillingContext(params: {
  processingJobId: string;
  userId?: string | null;
}): Extract<
  OpenRouterBillingContext,
  { billingScope: "content_entity_processing" }
> {
  return {
    billingScope: "content_entity_processing",
    processingJobId: params.processingJobId,
    ...(params.userId ? { userId: params.userId } : {}),
  };
}
