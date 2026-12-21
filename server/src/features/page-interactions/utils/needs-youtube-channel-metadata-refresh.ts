import { type YoutubeChannelContentEntity } from './save-content-entity-shared'

import { isNonEmptyString } from './is-non-empty-string'

export function needsYoutubeChannelMetadataRefresh(
    entity: Partial<YoutubeChannelContentEntity> | null,
): boolean {
    if (!entity) {
        return true
    }

    const title = entity.title?.trim()
    const externalId = entity.external_id?.trim()
    const url = entity.url?.trim()

    return (
        !title ||
        title === externalId ||
        title === url ||
        /^https?:\/\//i.test(title) ||
        title.includes('youtube.com/feeds/videos.xml') ||
        !isNonEmptyString(entity.description) ||
        !Array.isArray(entity.avatar) ||
        entity.avatar.length === 0 ||
        !Array.isArray(entity.banner) ||
        entity.banner.length === 0
    )
}
