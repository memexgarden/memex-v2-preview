import type {
    SaveLinkedInPostInput,
    SaveLinkedInPostOutput,
} from '@app/common/features/linkedIn/backend/types'
import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'

export async function saveLinkedInPost(
    payload: SaveLinkedInPostInput,
    deps: FunctionHandlerDeps,
): Promise<SaveLinkedInPostOutput> {
    const { url } = payload
    const { userId } = deps
    if (!userId) {
        throw new Error('User ID is missing')
    }
    if (!url?.trim()) {
        throw new Error('LinkedIn post URL is required')
    }

    return {
        entity: await deps.linkedInWorkflow.savePost({
            url,
            waitForIndexing: payload.waitForIndexing,
            deps,
        }),
    }
}

export const saveLinkedInPostOptions: FunctionHandlerOptions = {
    requiresAuth: true,
}
