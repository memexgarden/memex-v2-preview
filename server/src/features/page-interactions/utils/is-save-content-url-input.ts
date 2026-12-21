import {
    type SaveContentFunctionInput,
    type SaveContentItemInput,
    type SaveContentUrlInput,
} from './save-content-entity-shared'

import { isNonEmptyString } from './is-non-empty-string'

export function isSaveContentUrlInput(
    payload: SaveContentFunctionInput | SaveContentItemInput,
): payload is SaveContentUrlInput {
    if (!payload || typeof payload !== 'object') {
        return false
    }

    const data = (payload as { data?: Record<string, unknown> }).data
    return (
        data != null &&
        typeof data === 'object' &&
        typeof data.url === 'string' &&
        !isNonEmptyString(data.type)
    )
}
