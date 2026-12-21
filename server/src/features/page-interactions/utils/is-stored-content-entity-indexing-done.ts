import { type FunctionHandlerDeps } from './save-content-entity-shared'

import { INDEXING_DONE_STATUS } from './save-content-entity-shared'

export async function isStoredContentEntityIndexingDone(params: {
    deps: FunctionHandlerDeps
    contentEntityId: string
}): Promise<boolean> {
    const status =
        await params.deps.storage.pageInteractions.getContentEntityLifecycleStatus(
            params.contentEntityId,
        )
    return status === INDEXING_DONE_STATUS
}
