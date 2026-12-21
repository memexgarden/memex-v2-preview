import type {
    ChatThreadEntity,
    ContentEntity,
    TweetContentEntity,
} from '@app/common/features/page-interactions/types'
import type { SearchResultsRelatedContent } from '../logic/types'

export const createEmptySearchResultsRelatedContent =
    (): SearchResultsRelatedContent => ({
        extraEntities: [],
        referencesByContentEntityId: {},
        annotationEntities: [],
        referencedEntities: [],
        referencedTags: [],
        noteEntitiesByResultId: {},
        namedEntitiesByResultId: {},
    })

export const indexContentEntitiesById = (
    entities: ContentEntity[],
): Map<string, ContentEntity> =>
    new Map(entities.map((entity) => [entity.id, entity]))

export function extractDirectReferenceContentIds(
    entity: ContentEntity,
): string[] {
    if (entity.type === 'chatThread') {
        const thread = entity as ChatThreadEntity
        return Array.from(new Set(thread.reference_content_ids ?? []))
    }

    return []
}

export function getCanonicalContentEntityId(entity: ContentEntity): string {
    return entity.id
}

export function getReferenceOwnerContentIds(entity: ContentEntity): string[] {
    return [getCanonicalContentEntityId(entity)]
}

export function extractQuotedTweetContentIds(
    results: ContentEntity[],
): string[] {
    return Array.from(
        new Set(
            results.flatMap((entity) => {
                if (entity.type !== 'twitter') {
                    return []
                }

                const quoteTweetId = (entity as TweetContentEntity).quote_tweet
                return typeof quoteTweetId === 'string' &&
                    quoteTweetId.trim().length > 0
                    ? [quoteTweetId]
                    : []
            }),
        ),
    )
}
