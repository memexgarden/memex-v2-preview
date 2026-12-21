import {
    type ContentProcessingRetryPayload,
    type SaveContentItemInput,
} from './save-content-entity-shared'

export function withForcedRetryProcessing<T extends SaveContentItemInput>(
    payload: T,
): ContentProcessingRetryPayload<T> {
    return {
        ...payload,
        forceProcessing: true,
    }
}
