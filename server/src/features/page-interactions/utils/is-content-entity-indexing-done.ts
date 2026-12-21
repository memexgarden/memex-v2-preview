import { type ContentEntity } from './save-content-entity-shared'

import { hasIndexingDoneStatus } from './has-indexing-done-status'

export function isContentEntityIndexingDone(
    entity: Partial<ContentEntity> | null | undefined,
): boolean {
    return hasIndexingDoneStatus(entity)
}
