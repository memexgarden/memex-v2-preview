import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";
import { agentRuntimeServiceAuth } from "../../core/handlers/agent-runtime-service-auth";
import { GetAgentReferenceContextLogic } from "../logic/get-agent-reference-context-logic";

export { GetAgentReferenceContextLogic };

export async function getAgentReferenceContext(
  input: Parameters<GetAgentReferenceContextLogic["execute"]>[0],
  deps: FunctionHandlerDeps,
): ReturnType<GetAgentReferenceContextLogic["execute"]> {
  return new GetAgentReferenceContextLogic(deps).execute(input);
}

export const getAgentReferenceContextOptions: FunctionHandlerOptions = {
  demoAccess: "read",
  requiresAuth: true,
  serviceAuth: agentRuntimeServiceAuth,
};
