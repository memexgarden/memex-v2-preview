import type {
    ConnectSelfHostedInstanceInput,
    MemexServicesAccount,
} from '@app/common/features/memex-services/contracts'
import { runHandlerEffect } from '../../core/handlers/handler-effect'
import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'

export async function connectSelfHostedInstance(
    input: ConnectSelfHostedInstanceInput,
    deps: FunctionHandlerDeps,
): Promise<MemexServicesAccount> {
    if (!deps.userId) throw new Error('Authentication is required')
    return runHandlerEffect(
        deps.memexServicesWorkflow.connect(deps.userId, input),
        deps.request,
    )
}

export const connectSelfHostedInstanceOptions: FunctionHandlerOptions = {
    requiresAuth: true,
    requireServerVerifiedAuth: true,
}
