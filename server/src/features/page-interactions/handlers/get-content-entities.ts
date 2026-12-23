import type { GetContentEntitiesOutput } from "@app/common/features/page-interactions/handlers/types";
import { runHandlerEffect } from "../../core/handlers/handler-effect";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";
import { agentRuntimeServiceAuth } from "../../core/handlers/agent-runtime-service-auth";
import { GetContentEntitiesLogic } from "../logic/get-content-entities-logic";

export { GetContentEntitiesLogic };

export async function getContentEntities(
  input: Parameters<GetContentEntitiesLogic["execute"]>[0]["input"],
  deps: FunctionHandlerDeps,
): Promise<GetContentEntitiesOutput> {
  return runHandlerEffect(
    deps.pageInteractionsRuntimeWorkflow.getContentEntities({
      input,
      userId: deps.userId,
    }),
    deps.request,
  );
}

export const getContentEntitiesOptions: FunctionHandlerOptions = {
  demoAccess: "read",
  anonymousAccessAllowed: true,
  serviceAuth: agentRuntimeServiceAuth,
};
