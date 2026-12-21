import type { ContentEntity } from '@app/common/features/page-interactions/types'
import type { ExtUIContextType } from './types'

export type MemexContentEntityResolver = {
    getContentEntitiesById: () => Record<string, ContentEntity>
    getReferencesByContentEntityId: () => ExtUIContextType['globalState']['referencesByContentEntityId']
    getReferencesForContentEntityId: (
        id?: string,
    ) =>
        | ExtUIContextType['globalState']['referencesByContentEntityId'][string]
        | undefined
    resolveContentEntityByAnyId: <T extends ContentEntity = ContentEntity>(
        id?: string,
    ) => T | null
}

export const resolveContentEntityByAnyIdFromCache = <
    T extends ContentEntity = ContentEntity,
>(
    contentEntitiesById: Record<string, ContentEntity>,
    id?: string,
): T | null => {
    if (!id) return null
    const direct = contentEntitiesById[id]
    if (direct) return direct as T
    return (
        (Object.values(contentEntitiesById).find((entity) => {
            const contentId = (entity as { content_id?: unknown }).content_id
            return typeof contentId === 'string' && contentId === id
        }) as T | undefined) ?? null
    )
}

export const createContentEntityResolverFromState = (
    getState: () => ExtUIContextType['globalState'] | undefined,
): MemexContentEntityResolver => {
    const getContentEntitiesById = () => getState()?.contentEntities ?? {}
    const getReferencesByContentEntityId = () =>
        getState()?.referencesByContentEntityId ?? {}

    return {
        getContentEntitiesById,
        getReferencesByContentEntityId,
        resolveContentEntityByAnyId: <T extends ContentEntity = ContentEntity>(
            id?: string,
        ) =>
            resolveContentEntityByAnyIdFromCache<T>(
                getContentEntitiesById(),
                id,
            ),
        getReferencesForContentEntityId: (id) => {
            if (!id) return undefined
            const references = getReferencesByContentEntityId()
            if (references[id]) return references[id]
            const entity = resolveContentEntityByAnyIdFromCache(
                getContentEntitiesById(),
                id,
            )
            return entity ? references[entity.id] : undefined
        },
    }
}
