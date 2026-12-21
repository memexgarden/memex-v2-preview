import { isUuidString, type ContentEntity } from './save-content-entity-shared'

export function getContentEntityTagIds(
    entity: Partial<ContentEntity>,
): string[] {
    const tagIds = (entity as { tag_ids?: unknown }).tag_ids
    return Array.isArray(tagIds) ? tagIds.filter(isUuidString) : []
}
