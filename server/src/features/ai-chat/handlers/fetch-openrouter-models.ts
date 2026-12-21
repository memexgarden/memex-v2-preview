import type { OpenRouterModelSummary } from "@app/common/features/ai-chat/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";

export const fetchOpenRouterModelsOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};

export async function fetchOpenRouterModels(
  _input: Record<string, never>,
  deps: FunctionHandlerDeps,
): Promise<OpenRouterModelSummary[]> {
  return deps.aiChatWorkflow.fetchOpenRouterModels(deps.request.signal);
}
