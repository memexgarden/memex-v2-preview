import { type ContentEntity } from './save-content-entity-shared'

import { isContentEntityIndexingDone } from './is-content-entity-indexing-done'

export function isPdfReadyForAutoTagging(
    entity: Partial<ContentEntity>,
): boolean {
    return isContentEntityIndexingDone(entity)
}
