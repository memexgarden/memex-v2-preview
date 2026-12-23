import { Effect } from "effect";
import type {
  GetAgentReferenceContextInput,
  GetAgentReferenceContextOutput,
} from "@app/common/features/page-interactions/handlers/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";
import { agentRuntimeServiceAuth } from "../../core/handlers/agent-runtime-service-auth";

export function getAgentReferenceContext(
  input: GetAgentReferenceContextInput,
  deps: FunctionHandlerDeps,
): Effect.Effect<GetAgentReferenceContextOutput, unknown> {
  return Effect.tryPromise({
    try: () => deps.agentReferenceContextWorkflow.createLogic(deps),
    catch: (error) => error,
  }).pipe(
    Effect.flatMap((referenceContext) => referenceContext.execute(input)),
  );
}

export const getAgentReferenceContextOptions: FunctionHandlerOptions = {
  demoAccess: "read",
  requiresAuth: true,
  serviceAuth: agentRuntimeServiceAuth,
};
