import type {
  ExecuteMemexActionInput,
  ExecuteMemexActionOutput,
} from "@app/common/features/agent-actions/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";
import { agentRuntimeServiceAuth } from "../../core/handlers/agent-runtime-service-auth";
import { runHandlerEffect } from "../../core/handlers/handler-effect";

export async function executeAction(
  request: ExecuteMemexActionInput,
  deps: FunctionHandlerDeps,
): Promise<ExecuteMemexActionOutput> {
  const agentActions = await deps.agentActionsWorkflow.createLogic(deps);
  return runHandlerEffect(agentActions.execute(request), deps.request);
}

export const executeActionOptions: FunctionHandlerOptions = {
  requiresAuth: true,
  serviceAuth: agentRuntimeServiceAuth,
};
