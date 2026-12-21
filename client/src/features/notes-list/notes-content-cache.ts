import type {
    AnnotationEntity,
    ContentEntity,
    ContentEntityReference,
} from '@app/common/features/page-interactions/types'
import {
    getContentEntityReferenceIds,
    mergeContentEntityReferences,
} from '@app/common/features/page-interactions/types'
import { resolveContentEntityByAnyId } from '@/ui-scripts/content-entity-cache'

// How the notes list reads its page, the page's notes and an annotation's
// source from the content cache. Shared by the list's render and
// `NotesContentEntitiesLogic`, which picks the entries the render reads.

export function getContentEntityDisplayTitle(
    entity?: ContentEntity,
    options?: { allowIdFallback?: boolean },
): string | null {
    if (!entity) {
        return null
    }
    const allowIdFallback = options?.allowIdFallback ?? true

    if (
        entity.type === 'web' ||
        entity.type === 'pdf' ||
        entity.type === 'youtube' ||
        entity.type === 'youtubeShorts'
    ) {
        return (
            entity.title || entity.url || (allowIdFallback ? entity.id : null)
        )
    }

    if (
        entity.type === 'twitter' ||
        entity.type === 'reddit' ||
        entity.type === 'facebook' ||
        entity.type === 'tiktok' ||
        entity.type === 'linkedin'
    ) {
        return (
            ('text' in entity && typeof entity.text === 'string'
                ? entity.text
                : undefined) ||
            ('title' in entity && typeof entity.title === 'string'
                ? entity.title
                : undefined) ||
            ('description' in entity && typeof entity.description === 'string'
                ? entity.description
                : undefined) ||
            (allowIdFallback ? entity.id : null)
        )
    }

    if (entity.type === 'twitterProfile') {
        return (
            entity.author_name ||
            entity.description ||
            entity.author_handle ||
            (allowIdFallback ? entity.id : null)
        )
    }

    if (entity.type === 'youtubeChannel') {
        return (
            entity.title ||
            entity.description ||
            (allowIdFallback ? entity.id : null)
        )
    }

    return allowIdFallback ? entity.id : null
}

function resolveNotesContentEntityByAnyId(
    contentEntities: Record<string, ContentEntity>,
    id?: string,
): ContentEntity | undefined {
    if (!id) {
        return undefined
    }

    const direct = resolveContentEntityByAnyId({ contentEntities }, id)
    if (direct) {
        return direct
    }

    return Object.values(contentEntities).find((entity) => {
        const runtimeEntity = entity as ContentEntity & {
            content_id?: string
            userLibraryId?: string
        }

        return (
            runtimeEntity.content_id === id ||
            runtimeEntity.userLibraryId === id ||
            entity.external_id === id
        )
    })
}

export function getEquivalentContentEntityIds(
    entity: ContentEntity | null | undefined,
): string[] {
    if (!entity) {
        return []
    }

    const runtimeEntity = entity as ContentEntity & {
        content_id?: string
        userLibraryId?: string
    }

    return [
        entity.id,
        entity.external_id,
        runtimeEntity.content_id,
        runtimeEntity.userLibraryId,
    ]
        .filter((id): id is string => typeof id === 'string')
        .filter((id) => id.trim().length > 0)
}

export function getReferencesForCachedContentEntity(params: {
    id: string
    contentEntities: Record<string, ContentEntity>
    referencesByContentEntityId: Record<
        string,
        { contentEntityIds: ContentEntityReference[]; tagIds: string[] }
    >
}):
    | { contentEntityIds: ContentEntityReference[]; tagIds: string[] }
    | undefined {
    const entity = resolveContentEntityByAnyId(
        { contentEntities: params.contentEntities },
        params.id,
    )
    const referenceKeys = [
        ...new Set([params.id, ...getEquivalentContentEntityIds(entity)]),
    ]
    const matchingReferences = referenceKeys
        .map((referenceKey) => params.referencesByContentEntityId[referenceKey])
        .filter(
            (
                references,
            ): references is {
                contentEntityIds: ContentEntityReference[]
                tagIds: string[]
            } => references != null,
        )

    if (matchingReferences.length === 0) {
        return undefined
    }

    return {
        contentEntityIds:
            matchingReferences.reduce<ContentEntityReference[] | undefined>(
                (mergedReferences, references) =>
                    mergeContentEntityReferences(
                        mergedReferences,
                        references.contentEntityIds,
                    ),
                undefined,
            ) ?? [],
        tagIds: [
            ...new Set(
                matchingReferences.flatMap((references) => references.tagIds),
            ),
        ],
    }
}

export function resolveAnnotationSourceEntity(params: {
    annotationId: string
    contentEntities: Record<string, ContentEntity>
    referencesByContentEntityId: Record<
        string,
        { contentEntityIds: ContentEntityReference[]; tagIds: string[] }
    >
    visitedAnnotationIds?: Set<string>
}): ContentEntity | null {
    const visitedAnnotationIds =
        params.visitedAnnotationIds ?? new Set<string>()
    if (visitedAnnotationIds.has(params.annotationId)) {
        return null
    }
    visitedAnnotationIds.add(params.annotationId)

    const annotationEntity = resolveNotesContentEntityByAnyId(
        params.contentEntities,
        params.annotationId,
    ) as AnnotationEntity | null
    const cacheReferenceIds = getContentEntityReferenceIds(
        getReferencesForCachedContentEntity({
            id: params.annotationId,
            contentEntities: params.contentEntities,
            referencesByContentEntityId: params.referencesByContentEntityId,
        })?.contentEntityIds,
    )
    const fieldReferenceIds =
        annotationEntity?.type === 'annotation'
            ? (annotationEntity.reference_content_ids ?? [])
            : []
    const referenceIds = [
        ...new Set([...cacheReferenceIds, ...fieldReferenceIds]),
    ]

    for (const referenceId of referenceIds) {
        const entity = resolveNotesContentEntityByAnyId(
            params.contentEntities,
            referenceId,
        )
        if (!entity) {
            continue
        }

        if (entity.type === 'annotation') {
            const nestedSourceEntity = resolveAnnotationSourceEntity({
                ...params,
                annotationId: entity.id,
                visitedAnnotationIds,
            })
            if (nestedSourceEntity) {
                return nestedSourceEntity
            }
            continue
        }

        if (entity.type === 'selector') {
            const targetId = (entity as ContentEntity & { target_id?: string })
                .target_id
            const targetEntity = targetId
                ? resolveNotesContentEntityByAnyId(
                      params.contentEntities,
                      targetId,
                  )
                : undefined
            if (
                getContentEntityDisplayTitle(targetEntity, {
                    allowIdFallback: false,
                })
            ) {
                return targetEntity ?? null
            }
        }

        const title = getContentEntityDisplayTitle(entity, {
            allowIdFallback: false,
        })
        if (title) {
            return entity
        }
    }

    return null
}
