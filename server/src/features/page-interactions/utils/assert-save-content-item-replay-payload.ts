import { type SaveContentItemInput } from './save-content-entity-shared'

export function assertSaveContentItemReplayPayload(
    value: unknown,
): asserts value is SaveContentItemInput {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error('Stored content processing payload is not an object')
    }

    const data = (value as { data?: unknown }).data
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
        throw new Error('Stored content processing payload is missing data')
    }
}
