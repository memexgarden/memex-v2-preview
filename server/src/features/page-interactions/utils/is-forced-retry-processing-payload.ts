import { type SaveContentItemInput } from './save-content-entity-shared'

export function isForcedRetryProcessingPayload(
    payload: SaveContentItemInput,
): boolean {
    return (payload as { forceProcessing?: unknown }).forceProcessing === true
}
