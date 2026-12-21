import {
    extractTwitterVideoMediaEntries,
    type ContentEntity,
    type TweetContentEntity,
} from './save-content-entity-shared'

import { hasPlayableTweetVideoVariant } from './has-playable-tweet-video-variant'

export function shouldRefreshTwitterMetadata(
    entity: ContentEntity | null,
): entity is TweetContentEntity {
    if (!entity || entity.type !== 'twitter') {
        return false
    }

    if (!Array.isArray(entity.media) || entity.media.length === 0) {
        // A text post with complete outbound links can be saved from the
        // shared copy. Missing media URLs still need provider hydration.
        return !(
            entity.text?.trim() &&
            entity.links?.some(
                (link) => link.kind === 'link' && link.expanded_url,
            ) &&
            !entity.links.some((link) => link.kind === 'media')
        )
    }

    const videos = extractTwitterVideoMediaEntries(entity)
    if (!videos.length) {
        return false
    }

    return !hasPlayableTweetVideoVariant(entity.media)
}
