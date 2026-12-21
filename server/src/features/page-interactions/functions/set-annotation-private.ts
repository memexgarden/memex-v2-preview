import type {
    SetAnnotationPrivateInput,
    SetAnnotationPrivateOutput,
} from '@app/common/features/page-interactions/cloud-functions/types'
import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'
export { SetAnnotationPrivateLogic } from '../logic/set-annotation-private-logic'

export async function setAnnotationPrivate(
    input: SetAnnotationPrivateInput,
    deps: FunctionHandlerDeps,
): Promise<SetAnnotationPrivateOutput> {
    return deps.pageInteractionsRuntimeWorkflow.setAnnotationPrivate({
        input,
        userId: deps.userId,
        syncSearchContentUserIds: (contentId) =>
            deps.pageInteractionsRuntimeWorkflow.syncSearchContentUserIds({
                deps,
                contentId,
            }),
    })
}

export const setAnnotationPrivateOptions: FunctionHandlerOptions = {
    requiresAuth: true,
}
