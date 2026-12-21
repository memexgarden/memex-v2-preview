import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'
import type {
    UploadImageInput,
    UploadImageOutput,
} from '@app/common/features/images/functions/types'

export async function uploadImage(
    input: UploadImageInput,
    deps: FunctionHandlerDeps,
): Promise<UploadImageOutput> {
    if (!deps.userId) {
        throw new Error('User must be authenticated')
    }
    return deps.uploadImageWorkflow(input, deps)
}

export const uploadImageOptions: FunctionHandlerOptions = {
    requiresAuth: true,
}
