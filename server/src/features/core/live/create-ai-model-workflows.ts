import { OpenRouterApiError } from "~/features/open-router/types";
import { runBoundaryEffect } from "~/features/core/utils/boundary-effect";
import { AiChatLogic } from "~/features/ai-billing/logic/ai-chat-logic";
import { AIModelCatalogLogic } from "~/features/ai-model-catalog/logic/ai-model-catalog-logic";
import { AiIqService } from "~/features/ai-model-catalog/services/ai-iq-service";
import type {
  AiChatWorkflow,
  BackendLogicProps,
  FunctionHandlerDeps,
} from "../handlers/types";

export function createAiChatWorkflow({
  storage,
  services,
}: BackendLogicProps<
  "user" | "openRouterCredentials",
  "openRouter"
>): AiChatWorkflow {
  return new AiChatLogic({
    storage,
    services,
    isOpenRouterApiError: (error): error is OpenRouterApiError =>
      error instanceof OpenRouterApiError,
  });
}

export function createAiModelCatalogWorkflow({
  storage,
  services,
}: BackendLogicProps<
  "aiModelCatalog",
  "openRouter"
>): FunctionHandlerDeps["aiModelCatalogWorkflow"] {
  const logic = new AIModelCatalogLogic({
    storage,
    services: {
      openRouter: services.openRouter,
      aiIq: new AiIqService(),
    },
  });
  return {
    refreshOpenRouterModelCatalog: ({ signal, ...params }) =>
      runBoundaryEffect(logic.refreshOpenRouterModelCatalog(params), {
        signal,
      }),
  };
}
