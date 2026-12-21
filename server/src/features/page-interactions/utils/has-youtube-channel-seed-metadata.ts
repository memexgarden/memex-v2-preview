import { type YoutubeChannelContentEntity } from './save-content-entity-shared'

import { isNonEmptyString } from './is-non-empty-string'

export function hasYoutubeChannelSeedMetadata(
    entity: Partial<YoutubeChannelContentEntity>,
): boolean {
    return Boolean(
        isNonEmptyString(entity.title) ||
        isNonEmptyString(entity.description) ||
        isNonEmptyString(entity.channel_handle) ||
        isNonEmptyString(entity.avatar_path) ||
        (Array.isArray(entity.avatar) && entity.avatar.length > 0) ||
        (Array.isArray(entity.banner) && entity.banner.length > 0) ||
        (Array.isArray(entity.media) && entity.media.length > 0),
    )
}
