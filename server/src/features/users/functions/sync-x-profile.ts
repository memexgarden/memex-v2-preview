import type {
    SyncXProfileInput,
    SyncXProfileOutput,
} from '@app/common/features/users/cloud-functions/types'
import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'

export async function syncXProfile(
    input: SyncXProfileInput,
    deps: FunctionHandlerDeps,
): Promise<SyncXProfileOutput> {
    return deps.usersWorkflow.xProfileSetup.sync({
        input,
        userId: deps.userId,
    })
}

export const syncXProfileOptions: FunctionHandlerOptions = {
    requiresAuth: true,
    requireServerVerifiedAuth: true,
}
