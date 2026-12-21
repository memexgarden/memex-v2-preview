import type { ContentEntity } from '@app/common/features/page-interactions/types'
import type { FunctionHandlerDeps } from '../../../functions/types'

export async function getContentEntityById(params: {
    deps: { storage: Pick<FunctionHandlerDeps['storage'], 'pageInteractions'> }
    userId: string
    contentEntityId: string
}): Promise<ContentEntity | null> {
    const [entity] =
        await params.deps.storage.pageInteractions.getContentEntitiesByIds(
            [params.contentEntityId],
            { user_id: params.userId },
        )

    return entity ?? null
}
