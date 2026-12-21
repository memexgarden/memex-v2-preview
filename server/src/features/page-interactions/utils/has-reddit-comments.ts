import { type RedditContentEntity } from './save-content-entity-shared'

export function hasRedditComments(
    entity: Partial<RedditContentEntity>,
): entity is RedditContentEntity & {
    comments: NonNullable<RedditContentEntity['comments']>
} {
    return Array.isArray(entity.comments)
}
