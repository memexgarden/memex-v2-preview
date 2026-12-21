import { type TwitterProfileContentEntity } from './save-content-entity-shared'

import { isNonEmptyString } from './is-non-empty-string'

export function needsTwitterProfileMetadataRefresh(
    entity: Partial<TwitterProfileContentEntity> | null,
): boolean {
    if (!entity) {
        return true
    }

    return (
        !isNonEmptyString(entity.author_name) ||
        !isNonEmptyString(entity.author_handle) ||
        !isNonEmptyString(entity.author_id) ||
        typeof entity.description !== 'string' ||
        !isNonEmptyString(entity.url) ||
        !Array.isArray(entity.media) ||
        entity.media.length === 0
    )
}
