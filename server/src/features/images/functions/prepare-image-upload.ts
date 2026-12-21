import type {
    PrepareImageUploadInput,
    PrepareImageUploadOutput,
} from '@app/common/features/images/functions/types'
import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'

export const prepareImageUploadOptions: FunctionHandlerOptions = {
    requiresAuth: true,
}

export async function prepareImageUpload(
    input: PrepareImageUploadInput,
    deps: FunctionHandlerDeps,
): Promise<PrepareImageUploadOutput> {
    if (!deps.userId) {
        throw new Error('Authentication required')
    }

    return deps.prepareImageUploadWorkflow.execute({
        input,
        userId: deps.userId,
    })
}
