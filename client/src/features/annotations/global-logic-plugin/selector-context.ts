import { getContentEntityReferenceIds } from '@app/common/features/page-interactions/types'
import { jsonContentHasMemexReferenceId } from '@app/common/features/annotations/util/reference-content-ids'
import type { HighlightAnchoringGlobalState } from './index'
import type {
    AnnotationEntity,
    ContentEntity,
    SelectorEntity,
} from '@app/common/features/page-interactions/types'
import type { JSONContent } from '@tiptap/core'

export const resolveEntityFromCache = (
    cache: Record<string, ContentEntity>,
    id?: string,
): ContentEntity | undefined => {
    if (!id) {
        return undefined
    }
    const direct = cache[id]
    if (direct) {
        return direct
    }
    return undefined
}

const getCanonicalEntityIds = (entity?: ContentEntity): Set<string> => {
    const ids = new Set<string>()
    if (!entity) {
        return ids
    }

    ids.add(entity.id)
    return ids
}

const resolveSelectorPageIdentity = (
    cache: Record<string, ContentEntity>,
    selector: SelectorEntity,
): {
    externalId?: ContentEntity['external_id']
    page?: ContentEntity
} => {
    const canonicalSelector = selector
    const targetPage =
        canonicalSelector.target_entity ??
        resolveEntityFromCache(cache, canonicalSelector.target_id)

    return {
        externalId: canonicalSelector.external_id ?? targetPage?.external_id,
        page: targetPage,
    }
}

export const isSelectorOnCurrentPage = (params: {
    cache: Record<string, ContentEntity>
    currentContentEntityId?: string
    selector: SelectorEntity
}): boolean => {
    const { cache, currentContentEntityId, selector } = params
    if (!currentContentEntityId) {
        return false
    }

    if (selector.target_id === currentContentEntityId) {
        return true
    }

    const currentPage = resolveEntityFromCache(cache, currentContentEntityId)
    const currentPageIds = getCanonicalEntityIds(currentPage)
    const { externalId: selectorPageExternalId, page: selectorPage } =
        resolveSelectorPageIdentity(cache, selector)
    const selectorPageIds = getCanonicalEntityIds(selectorPage)

    for (const id of currentPageIds) {
        if (selectorPageIds.has(id)) {
            return true
        }
    }

    return (
        currentPage?.external_id != null &&
        selectorPageExternalId != null &&
        currentPage.external_id === selectorPageExternalId
    )
}

const getRuntimeEntityIds = (entity: ContentEntity): string[] => {
    return entity.id.length > 0 ? [entity.id] : []
}

const getEntityCreatedTimestamp = (entity: ContentEntity): number => {
    const runtimeEntity = entity as ContentEntity & {
        created_at?: number
        updated_at?: number
    }

    return runtimeEntity.created_at ?? runtimeEntity.updated_at ?? 0
}

const NOTE_CONTENT_STRUCTURAL_NODE_TYPES = new Set([
    'doc',
    'paragraph',
    'hardBreak',
    'bulletList',
    'orderedList',
    'listItem',
    'blockquote',
])

export const jsonContentHasUserNoteContent = (content: unknown): boolean => {
    if (!content || typeof content !== 'object') {
        return false
    }

    const nodes = Array.isArray(content) ? content : [content]
    for (const node of nodes) {
        if (!node || typeof node !== 'object') {
            continue
        }

        const jsonNode = node as JSONContent
        if (jsonNode.type === 'text' && jsonNode.text?.trim()) {
            return true
        }

        if (
            jsonNode.type &&
            jsonNode.type !== 'memex-reference' &&
            !NOTE_CONTENT_STRUCTURAL_NODE_TYPES.has(jsonNode.type)
        ) {
            return true
        }

        if (jsonContentHasUserNoteContent(jsonNode.content)) {
            return true
        }
    }

    return false
}

function getAnnotationCandidateIdsForSelector(
    globalState: HighlightAnchoringGlobalState,
    selector: SelectorEntity,
): Set<string> {
    const referencesByContentEntityId =
        globalState.referencesByContentEntityId ?? {}
    const contentEntities = globalState.contentEntities ?? {}
    const candidateIds = new Set<string>()

    const targetIds = new Set<string>([
        ...getRuntimeEntityIds(selector),
        selector.target_id,
    ])
    const targetEntity = resolveEntityFromCache(
        contentEntities,
        selector.target_id,
    )
    if (targetEntity) {
        for (const targetId of getRuntimeEntityIds(targetEntity)) {
            targetIds.add(targetId)
        }
    }

    for (const targetId of targetIds) {
        const refs = referencesByContentEntityId[targetId]
        if (!refs) {
            continue
        }

        for (const contentEntityId of getContentEntityReferenceIds(
            refs.contentEntityIds,
        )) {
            const entity = resolveEntityFromCache(
                contentEntities,
                contentEntityId,
            )
            if (entity?.type === 'annotation') {
                candidateIds.add(entity.id)
            }
        }
    }

    if (candidateIds.size > 0) {
        return candidateIds
    }

    for (const entity of Object.values(contentEntities)) {
        if (entity.type === 'annotation') {
            candidateIds.add(entity.id)
        }
    }

    return candidateIds
}

function annotationReferencesSelector(
    globalState: HighlightAnchoringGlobalState,
    params: {
        annotation: AnnotationEntity
        selectorIds: Set<string>
    },
): boolean {
    const { annotation, selectorIds } = params

    for (const selectorId of selectorIds) {
        if (
            annotation.content &&
            jsonContentHasMemexReferenceId(annotation.content, selectorId)
        ) {
            return true
        }
    }

    const runtimeAnnotation = annotation as AnnotationEntity & {
        reference_content_ids?: string[]
    }

    if (
        runtimeAnnotation.reference_content_ids?.some((referenceId) =>
            selectorIds.has(referenceId),
        )
    ) {
        return true
    }

    const referencesByContentEntityId =
        globalState.referencesByContentEntityId ?? {}
    return getRuntimeEntityIds(runtimeAnnotation).some((annotationId) =>
        getContentEntityReferenceIds(
            referencesByContentEntityId[annotationId]?.contentEntityIds,
        ).some((referenceId) => selectorIds.has(referenceId)),
    )
}

export function findAnnotationsBySelectorId(
    globalState: HighlightAnchoringGlobalState,
    selectorId: string,
): AnnotationEntity[] {
    const contentEntities = globalState.contentEntities ?? {}
    const selector = resolveEntityFromCache(contentEntities, selectorId)
    const selectorIds =
        selector?.type === 'selector'
            ? new Set(getRuntimeEntityIds(selector))
            : new Set([selectorId])

    const candidateIds =
        selector?.type === 'selector'
            ? getAnnotationCandidateIdsForSelector(globalState, selector)
            : new Set(
                  Object.values(contentEntities)
                      .filter((entity) => entity.type === 'annotation')
                      .map((entity) => entity.id),
              )

    const matchingAnnotations = [...candidateIds]
        .map((candidateId) =>
            resolveEntityFromCache(contentEntities, candidateId),
        )
        .filter(
            (entity): entity is AnnotationEntity =>
                entity?.type === 'annotation' &&
                annotationReferencesSelector(globalState, {
                    annotation: entity,
                    selectorIds,
                }),
        )

    if (matchingAnnotations.length === 0) {
        return []
    }

    matchingAnnotations.sort((a, b) => {
        const timestampDifference =
            getEntityCreatedTimestamp(b) - getEntityCreatedTimestamp(a)
        if (timestampDifference !== 0) {
            return timestampDifference
        }

        return b.id.localeCompare(a.id)
    })

    return matchingAnnotations
}
