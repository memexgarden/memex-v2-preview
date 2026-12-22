import type {
  GetAgentReferenceContextInput,
  GetAgentReferenceContextOutput,
} from "@app/common/features/page-interactions/cloud-functions/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";
import { agentRuntimeServiceAuth } from "../../core/handlers/agent-runtime-service-auth";

export async function getAgentReferenceContext(
  input: GetAgentReferenceContextInput,
  deps: FunctionHandlerDeps,
): Promise<GetAgentReferenceContextOutput> {
  const referenceContext =
    await deps.agentReferenceContextWorkflow.createLogic(deps);
  return referenceContext.execute(input);
}

export const getAgentReferenceContextOptions: FunctionHandlerOptions = {
  demoAccess: "read",
  requiresAuth: true,
  serviceAuth: agentRuntimeServiceAuth,
};
