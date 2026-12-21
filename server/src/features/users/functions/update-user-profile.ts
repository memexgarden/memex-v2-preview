import type {
    UpdateUserProfileInput,
    UpdateUserProfileOutput,
} from '@app/common/features/users/cloud-functions/types'
import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '~/functions/types'

export const updateUserProfileOptions: FunctionHandlerOptions = {
    requiresAuth: true,
}

export async function updateUserProfile(
    input: UpdateUserProfileInput,
    deps: FunctionHandlerDeps,
): Promise<UpdateUserProfileOutput> {
    return deps.usersWorkflow.updateUserProfile.execute({
        input,
        userId: deps.userId,
    })
}
