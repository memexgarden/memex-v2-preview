import { type ContentEntity } from './save-content-entity-shared'

import { getReturnedContentEntityId } from './get-returned-content-entity-id'

export function dedupeFetchedEntities(
    entities: ContentEntity[] | undefined,
): ContentEntity[] | undefined {
    if (!entities?.length) {
        return undefined
    }

    const deduped = new Map<string, ContentEntity>()
    for (const entity of entities) {
        const key = getReturnedContentEntityId(entity) ?? entity.id
        if (!key) {
            continue
        }
        deduped.set(key, entity)
    }

    return deduped.size > 0 ? [...deduped.values()] : undefined
}
