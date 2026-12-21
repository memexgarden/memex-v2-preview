import {
    generateUUID,
    isUuidString,
    type ContentEntity,
} from './save-content-entity-shared'

import { shouldUseGeneratedUuidContentId } from './should-use-generated-uuid-content-id'

export function normalizeGeneratedUuidContentEntityId<
    T extends Partial<ContentEntity>,
>(data: T): T {
    const type = typeof data.type === 'string' ? data.type : ''
    if (!shouldUseGeneratedUuidContentId(type)) {
        return data
    }

    const requestedId = typeof data.id === 'string' ? data.id.trim() : ''
    if (isUuidString(requestedId)) {
        return {
            ...data,
            id: requestedId,
        }
    }

    return {
        ...data,
        id: generateUUID(),
    }
}
