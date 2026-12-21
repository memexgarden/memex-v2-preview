import { type ContentEntity } from './save-content-entity-shared'

export function resolveSavedReferenceId(
    entity: ContentEntity,
    clientReferenceId: string,
): string {
    if (typeof entity.id === 'string' && entity.id.trim().length > 0) {
        return entity.id
    }

    const contentEntityId = (entity as { contentEntityId?: unknown })
        .contentEntityId
    if (
        typeof contentEntityId === 'string' &&
        contentEntityId.trim().length > 0
    ) {
        return contentEntityId
    }

    return clientReferenceId
}
