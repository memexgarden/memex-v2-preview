import {
    normalizeRedditMediaEntries,
    type RedditContentEntity,
} from './save-content-entity-shared'

export function normalizeRedditEntityForSave(
    entity: Partial<RedditContentEntity>,
): Partial<RedditContentEntity> {
    const { media_urls: _mediaUrls, ...rest } = entity
    const media = normalizeRedditMediaEntries(entity)

    return {
        ...rest,
        ...(media.length > 0 ? { media } : {}),
    }
}
