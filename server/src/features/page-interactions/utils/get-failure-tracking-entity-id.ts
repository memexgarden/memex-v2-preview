import {
    type ContentEntity,
    type SaveContentInput,
} from './save-content-entity-shared'

import { isNonEmptyString } from './is-non-empty-string'

export function getFailureTrackingEntityId(
    payload: SaveContentInput,
    savedEntity?: ContentEntity,
): string | undefined {
    if (isNonEmptyString(payload.sourceContentId)) {
        return payload.sourceContentId
    }

    if (savedEntity) {
        const savedEntityWithContentId = savedEntity as ContentEntity & {
            contentEntityId?: string
        }
        if (isNonEmptyString(savedEntityWithContentId.contentEntityId)) {
            return savedEntityWithContentId.contentEntityId
        }
        if (isNonEmptyString(savedEntityWithContentId.id)) {
            return savedEntityWithContentId.id
        }
    }
    if (isNonEmptyString(payload.data.id)) {
        return payload.data.id
    }
    if (isNonEmptyString(payload.data.external_id)) {
        return payload.data.external_id
    }

    return undefined
}
