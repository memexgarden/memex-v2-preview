import type { ContentEntity } from '@app/common/features/page-interactions/types'

export type ContentEntityWithRuntimeAliases = ContentEntity & {
    content_id?: unknown
    contentEntityId?: unknown
}

export function getEntityLookupIds(
    entity: ContentEntity,
): ContentEntity['id'][] {
    const entityWithAliases = entity as ContentEntityWithRuntimeAliases
    return [
        entityWithAliases.id,
        entityWithAliases.content_id,
        entityWithAliases.contentEntityId,
    ].filter(
        (id, index, ids): id is ContentEntity['id'] =>
            typeof id === 'string' &&
            id.trim().length > 0 &&
            ids.indexOf(id) === index,
    )
}

export function resolveContentEntityByAnyId({
    id,
    contentEntities,
}: {
    id: string
    contentEntities: Record<string, ContentEntity> | null | undefined
}): ContentEntity | undefined {
    const entities = contentEntities ?? {}
    const direct = entities[id]
    if (direct) {
        return direct
    }
    for (const entity of Object.values(entities)) {
        if (entity != null && getEntityLookupIds(entity).includes(id)) {
            return entity
        }
    }
    return undefined
}

export function getExternalReferenceCounters({
    referenceMap,
    contentEntities,
}: {
    referenceMap: Record<string, number>
    contentEntities: Record<string, ContentEntity>
}): Record<string, number> {
    const countersByAnyId: Record<string, number> = {
        ...referenceMap,
    }

    for (const [referenceId, counter] of Object.entries(referenceMap)) {
        const resolved = resolveContentEntityByAnyId({
            id: referenceId,
            contentEntities,
        })
        if (!resolved) {
            continue
        }

        if (
            typeof resolved.id === 'string' &&
            resolved.id.length > 0 &&
            countersByAnyId[resolved.id] == null
        ) {
            countersByAnyId[resolved.id] = counter
        }
        for (const lookupId of getEntityLookupIds(resolved)) {
            if (countersByAnyId[lookupId] == null) {
                countersByAnyId[lookupId] = counter
            }
        }
    }

    return countersByAnyId
}
