import { type YoutubeVideoLikeContentEntity } from './save-content-entity-shared'

export function getPreferredYoutubePublishedAtForSave(params: {
    resolvedEntity: Partial<YoutubeVideoLikeContentEntity>
    existingEntity: YoutubeVideoLikeContentEntity | null
}): number | undefined {
    if (
        typeof params.resolvedEntity.published_at === 'number' &&
        Number.isFinite(params.resolvedEntity.published_at)
    ) {
        return params.resolvedEntity.published_at
    }

    if (
        params.existingEntity != null &&
        typeof params.existingEntity.published_at === 'number' &&
        Number.isFinite(params.existingEntity.published_at)
    ) {
        return params.existingEntity.published_at
    }

    return undefined
}
