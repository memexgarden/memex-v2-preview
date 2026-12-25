import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
  NonStreamingChatRequest,
} from "../../core/handlers/types";
import { assertUserCanWrite } from "@app/common/features/core/utils/read-only-demo-error";
import { runHandlerEffect } from "../../core/handlers/handler-effect";
import { parseAIModelSelection } from "@app/common/features/core/utils/billing/ai-billing";

export const llmRequestNonStreamingOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};

export async function llmRequestNonStreaming(
  input: NonStreamingChatRequest,
  deps: FunctionHandlerDeps,
): Promise<string> {
  const userId = deps.userId;
  if (!userId) {
    throw new Error("Authentication is required");
  }
  assertUserCanWrite(userId);

  const modelSelection = parseAIModelSelection(input.modelSelection);
  if (!modelSelection) {
    throw new Error("A valid AI model selection is required");
  }
  return runHandlerEffect(
    deps.aiChatWorkflow.requestNonStreaming({
      input,
      userId,
      modelSelection,
      signal: deps.request.signal,
    }),
    deps.request,
  );
}
