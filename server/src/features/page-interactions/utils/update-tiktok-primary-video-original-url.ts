import {
    extractPrimaryTiktokVideoEntry,
    type TiktokContentEntity,
} from './save-content-entity-shared'

export function updateTiktokPrimaryVideoOriginalUrl(
    entity: Partial<TiktokContentEntity>,
    originalUrl: string,
): Partial<TiktokContentEntity> {
    const primaryVideo = extractPrimaryTiktokVideoEntry(entity)
    if (!primaryVideo) {
        return entity
    }

    return {
        ...entity,
        media: (entity.media ?? []).map((entry) =>
            entry === primaryVideo
                ? {
                      ...entry,
                      original_url: originalUrl,
                  }
                : entry,
        ),
    }
}
