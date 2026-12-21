import type {
    ExecuteMemexActionInput,
    ExecuteMemexActionOutput,
} from '@app/common/features/agent-actions'
import { AgentActionsLogic } from '~/features/agent-actions/logic/agent-actions-logic'
import { runBoundaryEffect } from '~/features/core/handlers/handler-effect'
import type { FunctionHandlerDeps } from './types'

export function runAgentAction(
    request: ExecuteMemexActionInput,
    deps: FunctionHandlerDeps,
): Promise<ExecuteMemexActionOutput> {
    return runBoundaryEffect(new AgentActionsLogic(deps).execute(request), {
        signal: deps.request?.signal,
    })
}
