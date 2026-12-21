import { type SaveContentInputInternal } from './save-content-entity-shared'

import { sanitizeTagIds } from './sanitize-tag-ids'
import { sanitizeTagNames } from './sanitize-tag-names'

export function hasRequestedSaveTags(
    payload: Pick<SaveContentInputInternal, 'tags' | 'tag_ids'>,
): boolean {
    return (
        sanitizeTagNames(payload.tags).length > 0 ||
        sanitizeTagIds(payload.tag_ids).length > 0
    )
}
