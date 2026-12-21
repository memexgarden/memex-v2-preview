import { Effect } from 'effect'
import type {
    ExecuteMemexActionInput,
    ExecuteMemexActionOutput,
} from '@app/common/features/agent-actions'
import type { FunctionHandlerDeps } from '../../../functions/types'
import { resolveAuthenticatedRequestUser } from '../../mcp-server/oauth'
import {
    executeAccountActionWorkflow,
    isAccountActionId,
} from './execute-account-actions'
import { executeActionWorkflow } from './execute-action'

export class AgentActionsLogic {
    constructor(private readonly deps: FunctionHandlerDeps) {}

    execute(
        request: ExecuteMemexActionInput,
    ): Effect.Effect<ExecuteMemexActionOutput, unknown> {
        return Effect.gen({ self: this }, function* () {
            // MCP and execute-action dispatch these directly, bypassing the
            // manage-x-developer-credentials function's session check.
            if (
                !this.deps.isServiceRequest &&
                (request.actionId === 'x.credentials.status' ||
                    request.actionId === 'x.credentials.prepare' ||
                    request.actionId === 'x.credentials.save')
            ) {
                const auth = yield* Effect.tryPromise({
                    try: () =>
                        resolveAuthenticatedRequestUser({
                            request: this.deps.request,
                            deps: this.deps,
                            requireServerVerifiedAuth: true,
                        }),
                    catch: (error) => error,
                })
                if (!auth.ok || auth.userId !== this.deps.userId) {
                    return yield* Effect.fail(
                        Object.assign(
                            new Error(
                                'A verified session is required for X credentials',
                            ),
                            { httpStatus: 401 },
                        ),
                    )
                }
            }
            if (isAccountActionId(request.actionId)) {
                return yield* executeAccountActionWorkflow(request, this.deps)
            }
            // Legacy Promise-based actions include user writes, so keep them
            // uninterruptible (Rule W) until converted individually.
            return yield* Effect.tryPromise({
                try: () => executeActionWorkflow(request, this.deps),
                catch: (error) => error,
            }).pipe(Effect.uninterruptible)
        })
    }
}
