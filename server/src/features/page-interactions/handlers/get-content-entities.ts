import { Effect } from "effect";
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
): ReturnType<GetContentEntitiesLogic["execute"]> {
  return runHandlerEffect(
    Effect.tryPromise({
      try: (signal) =>
        deps.pageInteractionsRuntimeWorkflow.getContentEntities({
          input,
          userId: deps.userId,
          signal,
        }),
      catch: (error) => error,
    }),
    deps.request,
  );
}

export const getContentEntitiesOptions: FunctionHandlerOptions = {
  demoAccess: "read",
  anonymousAccessAllowed: true,
  serviceAuth: agentRuntimeServiceAuth,
};
