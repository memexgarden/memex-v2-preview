import {
    extractTwitterVideoMediaEntries,
    type TweetContentEntity,
} from './save-content-entity-shared'

export function hasPlayableTweetVideoVariant(
    media: TweetContentEntity['media'] | undefined,
): boolean {
    return extractTwitterVideoMediaEntries({ media }).some(
        (video) => !!video.original_url?.trim().length,
    )
}
