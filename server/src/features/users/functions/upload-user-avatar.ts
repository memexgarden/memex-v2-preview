import type {
    UploadUserAvatarInput,
    UploadUserAvatarOutput,
} from '@app/common/features/users/cloud-functions/types'
import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '~/functions/types'

export const uploadUserAvatarOptions: FunctionHandlerOptions = {
    requiresAuth: true,
}

export async function uploadUserAvatar(
    input: UploadUserAvatarInput,
    deps: FunctionHandlerDeps,
): Promise<UploadUserAvatarOutput> {
    return deps.usersWorkflow.uploadUserAvatar.execute({
        input,
        userId: deps.userId,
    })
}
