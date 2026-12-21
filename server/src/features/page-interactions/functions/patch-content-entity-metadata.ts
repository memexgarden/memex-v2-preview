import type {
    PatchContentEntityMetadataInput,
    PatchContentEntityMetadataOutput,
} from '@app/common/features/page-interactions/cloud-functions/types'
import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'
export { PatchContentEntityMetadataLogic } from '../logic/patch-content-entity-metadata-logic'

export async function patchContentEntityMetadata(
    input: PatchContentEntityMetadataInput,
    deps: FunctionHandlerDeps,
): Promise<PatchContentEntityMetadataOutput> {
    return deps.pageInteractionsRuntimeWorkflow.patchContentEntityMetadata({
        input,
        userId: deps.userId,
        syncSearchContentUserIds: (contentId) =>
            deps.pageInteractionsRuntimeWorkflow.syncSearchContentUserIds({
                deps,
                contentId,
            }),
    })
}

export const patchContentEntityMetadataOptions: FunctionHandlerOptions = {
    requiresAuth: true,
}
