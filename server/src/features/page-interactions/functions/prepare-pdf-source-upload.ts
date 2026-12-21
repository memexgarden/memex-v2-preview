import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'
import type {
    PreparePdfSourceUploadInput,
    PreparePdfSourceUploadOutput,
} from '@app/common/features/page-interactions/cloud-functions/types'

export { PreparePdfSourceUploadLogic } from '../logic/prepare-pdf-source-upload-logic'

export async function preparePdfSourceUpload(
    input: PreparePdfSourceUploadInput,
    deps: FunctionHandlerDeps,
): Promise<PreparePdfSourceUploadOutput> {
    return deps.pageInteractionsRuntimeWorkflow.preparePdfSourceUpload({
        input,
        userId: deps.userId,
    })
}

export const preparePdfSourceUploadOptions: FunctionHandlerOptions = {
    requiresAuth: true,
}
