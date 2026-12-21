import {
    extractPrimaryYoutubeVideoEntry,
    type YoutubeContentEntity,
} from './save-content-entity-shared'

import { isNonEmptyString } from './is-non-empty-string'

export function hasPlayableYoutubeMedia(
    media: YoutubeContentEntity['media'] | undefined,
): boolean {
    const primaryVideo = extractPrimaryYoutubeVideoEntry({ media })
    return (
        isNonEmptyString(primaryVideo?.original_url) ||
        isNonEmptyString(primaryVideo?.audio_url)
    )
}
