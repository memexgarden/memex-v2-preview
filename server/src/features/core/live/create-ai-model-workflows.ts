import { OpenRouterApiError } from "~/features/open-router/types";
import { AiChatLogic } from "~/features/ai-billing/logic/ai-chat-logic";
import { AIModelCatalogLogic } from "~/features/ai-model-catalog/logic/ai-model-catalog-logic";
import { AiIqService } from "~/features/ai-model-catalog/services/ai-iq-service";
import { HttpModelCatalogWorkerService } from "~/features/ai-model-catalog/services/http-model-catalog-worker-service";
import { getEnv, isEmulator } from "../utils/env";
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
  "aiModelCatalog" | "openRouterCredentials",
  "openRouter"
>): FunctionHandlerDeps["aiModelCatalogWorkflow"] {
  return new AIModelCatalogLogic({
    storage,
    services: {
      openRouter: services.openRouter,
      aiIq: new AiIqService(),
      modelCatalogWorker: new HttpModelCatalogWorkerService({
        serviceUrl:
          getEnv("BACKGROUND_WORKERS_URL") ||
          (isEmulator() ? "http://127.0.0.1:8082" : ""),
        authToken: getEnv("BACKGROUND_WORKER_SERVICE_TOKEN"),
        fetch: (...args) => fetch(...args),
      }),
    },
  });
}
