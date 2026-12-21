import type {
    DeleteContentEntityInput,
    DeleteContentEntityOutput,
} from '@app/common/features/page-interactions/cloud-functions/types'
import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'
import { captureBackendSentryException } from '../../../runtime/core/process-error-handler'
import { DeleteContentEntityLogic } from '../logic/delete-content-entity-logic'

export { DeleteContentEntityLogic }

export async function deleteContentEntity(
    input: DeleteContentEntityInput,
    deps: FunctionHandlerDeps,
): Promise<DeleteContentEntityOutput> {
    try {
        return await deps.pageInteractionsRuntimeWorkflow.deleteContentEntity({
            input,
            userId: deps.userId,
        })
    } catch (error: unknown) {
        await captureBackendSentryException(error, {
            context: 'page-interactions:delete-content-entity',
            extras: {
                kind: input?.kind,
                userId: deps.userId ?? undefined,
            },
        })
        throw error
    }
}

export const deleteContentEntityOptions: FunctionHandlerOptions = {
    requiresAuth: true,
}
