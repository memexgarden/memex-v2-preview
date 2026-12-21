import { type FunctionHandlerDeps } from './save-content-entity-shared'

import { getReturnedContentEntityId } from './get-returned-content-entity-id'
import { getContentEntityById } from './get-content-entity-by-id'

export async function resolveReferenceIdForSave(params: {
    deps: { storage: Pick<FunctionHandlerDeps['storage'], 'pageInteractions'> }
    userId: string
    referenceId: string
    savedReferenceIdsByClientId?: Map<string, string>
}): Promise<string> {
    const savedReferenceId = params.savedReferenceIdsByClientId?.get(
        params.referenceId,
    )
    if (savedReferenceId) {
        return savedReferenceId
    }

    const existingEntity = await getContentEntityById({
        deps: params.deps,
        userId: params.userId,
        contentEntityId: params.referenceId,
    })
    if (!existingEntity) {
        return params.referenceId
    }

    return getReturnedContentEntityId(existingEntity) ?? params.referenceId
}
