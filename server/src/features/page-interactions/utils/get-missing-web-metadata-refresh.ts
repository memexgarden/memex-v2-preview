import {
    type ContentEntity,
    type PageEntity,
} from './save-content-entity-shared'

export function getMissingWebMetadataRefresh(
    existingEntity: ContentEntity | null,
    incomingEntity: Partial<ContentEntity>,
): Partial<PageEntity> | null {
    if (existingEntity?.type !== 'web' || incomingEntity.type !== 'web') {
        return null
    }

    const existingWebEntity = existingEntity as PageEntity
    const incomingWebEntity = incomingEntity as PageEntity
    const refresh: Partial<PageEntity> = {}
    const incomingPublishedAt = incomingWebEntity.published_at
    const existingPublishedAt = existingWebEntity.published_at

    if (
        typeof incomingPublishedAt === 'number' &&
        Number.isFinite(incomingPublishedAt) &&
        !(
            typeof existingPublishedAt === 'number' &&
            Number.isFinite(existingPublishedAt)
        )
    ) {
        refresh.published_at = incomingPublishedAt
    }

    return Object.keys(refresh).length > 0 ? refresh : null
}
