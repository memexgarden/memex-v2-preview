import type {
    ContentEntity,
    LinkedInContentEntity,
    TweetContentEntity,
} from '@app/common/features/page-interactions/types'
import { getContentEntityUrl } from '@/utils/page-interactions'
import type { SearchResultEntity } from '../search-container/logic'
import type { ImageUrlRuntimeConfig } from '@app/common/services/runtime-config'
import { resolveEntityFromCache } from '@/utils/content-entity'

type MissingQuotedContentReference = {
    id: string
    expectedType: 'twitter' | 'linkedin'
    label: string
}

export const getMissingQuotedContentReference = (params: {
    entity: ContentEntity
    contentEntitiesById: Record<string, ContentEntity>
}): MissingQuotedContentReference | null => {
    const quoteReference =
        params.entity.type === 'twitter'
            ? {
                  id: (params.entity as TweetContentEntity).quote_tweet,
                  expectedType: 'twitter' as const,
                  label: 'quoted tweet',
              }
            : params.entity.type === 'linkedin'
              ? {
                    id: (params.entity as LinkedInContentEntity).quote_post,
                    expectedType: 'linkedin' as const,
                    label: 'quoted LinkedIn post',
                }
              : null
    const quotedContentEntityId = quoteReference?.id?.trim()
    if (!quoteReference || !quotedContentEntityId) {
        return null
    }
    const quotedEntity = resolveEntityFromCache(
        params.contentEntitiesById,
        quotedContentEntityId,
    )
    return quotedEntity?.type === quoteReference.expectedType
        ? null
        : {
              id: quotedContentEntityId,
              expectedType: quoteReference.expectedType,
              label: quoteReference.label,
          }
}

export const getEntityShareUrl = (params: {
    entity: SearchResultEntity
    runtimeConfig?: ImageUrlRuntimeConfig
    userId?: string
    getParentEntity: (id: string) => ContentEntity | undefined
    getRelatedContentIds?: (id: string) => string[] | undefined
}): string | null => {
    if (
        params.entity.type === 'annotation' ||
        params.entity.type === 'chatThread' ||
        params.runtimeConfig == null
    ) {
        return null
    }

    return (
        getContentEntityUrl(params.entity, params.runtimeConfig, {
            userId: params.userId,
            getParentEntity: params.getParentEntity,
            getRelatedContentIds: params.getRelatedContentIds,
        }) ?? null
    )
}
