import type {
  EnrichKindleClippingsBooksInput,
  EnrichKindleClippingsBooksOutput,
} from "@app/common/features/kindle-clippings/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";

export async function enrichKindleClippingsBooks(
  payload: EnrichKindleClippingsBooksInput,
  deps: FunctionHandlerDeps,
): Promise<EnrichKindleClippingsBooksOutput> {
  return deps.kindleClippingsWorkflow.enrichBooks(payload, deps);
}

export const enrichKindleClippingsBooksOptions: FunctionHandlerOptions = {
  requiresAuth: false,
  passThroughInvalidAuth: true,
};
