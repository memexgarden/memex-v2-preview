import { isUuidString } from './save-content-entity-shared'

export function sanitizeTagIds(tagIds?: string[]): string[] {
    if (!tagIds?.length) {
        return []
    }

    return [...new Set(tagIds.filter(isUuidString))]
}
