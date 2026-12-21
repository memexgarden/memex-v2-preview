import type {
    ExecuteMemexActionInput,
    ExecuteMemexActionOutput,
} from '@app/common/features/agent-actions'
import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'
import { agentRuntimeServiceAuth } from '../../../functions/agent-runtime-service-auth'
import { runHandlerEffect } from '../../core/handlers/handler-effect'
import { AgentActionsLogic } from '../logic/agent-actions-logic'

export async function executeAction(
    request: ExecuteMemexActionInput,
    deps: FunctionHandlerDeps,
): Promise<ExecuteMemexActionOutput> {
    return runHandlerEffect(
        new AgentActionsLogic(deps).execute(request),
        deps.request,
    )
}

export const executeActionOptions: FunctionHandlerOptions = {
    requiresAuth: true,
    serviceAuth: agentRuntimeServiceAuth,
}
