import type { GetAvailableTagNamesOutput } from '@app/common/features/page-interactions/cloud-functions/types'
import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '~/functions/types'

export async function getAvailableTagNames(
    _payload: Record<string, never>,
    deps: FunctionHandlerDeps,
): Promise<GetAvailableTagNamesOutput> {
    const { userId } = deps
    if (!userId) {
        throw new Error('Authentication required')
    }

    const { tagNames } =
        await deps.pageInteractionsRuntimeWorkflow.listAvailableTags({}, deps)
    return { tagNames }
}

export const getAvailableTagNamesOptions: FunctionHandlerOptions = {
    demoAccess: 'read',
    requiresAuth: true,
}
