import type { OpenRouterModelSummary } from "@app/common/features/ai-chat/types";
import { runHandlerEffect } from "../../core/handlers/handler-effect";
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
  return runHandlerEffect(
    deps.aiChatWorkflow.fetchOpenRouterModels(),
    deps.request,
  );
}
