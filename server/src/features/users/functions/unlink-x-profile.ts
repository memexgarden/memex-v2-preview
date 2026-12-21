import type {
    UnlinkXProfileInput,
    UnlinkXProfileOutput,
} from '@app/common/features/users/cloud-functions/types'
import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '~/functions/types'

export const unlinkXProfileOptions: FunctionHandlerOptions = {
    requiresAuth: true,
    requireServerVerifiedAuth: true,
}

export async function unlinkXProfile(
    _input: UnlinkXProfileInput,
    deps: FunctionHandlerDeps,
): Promise<UnlinkXProfileOutput> {
    return deps.usersWorkflow.unlinkXProfile.execute({
        userId: deps.userId,
        request: deps.request,
        getApiUrl: () => deps.getApiUrl(),
    })
}
