import {
    extractPrimaryTiktokVideoEntry,
    type TiktokContentEntity,
} from './save-content-entity-shared'

export function getIncomingTiktokSourceUrl(
    entity: Partial<TiktokContentEntity>,
): string | undefined {
    return (
        extractPrimaryTiktokVideoEntry(entity)?.original_url?.trim() ||
        undefined
    )
}
