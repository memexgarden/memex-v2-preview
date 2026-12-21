import { extractMemexReferenceIdsFromJSONContent } from '@app/common/features/annotations/util/reference-content-ids'
import {
    type AnnotationEntity,
    getContentEntityReferenceIds,
} from '@app/common/features/page-interactions/types'
import type { ExtUIContextType } from '@/ui-scripts/types'

export const isCollectionReferenceId = (referenceId: string): boolean =>
    referenceId.startsWith('view:') ||
    referenceId.startsWith('feed:') ||
    referenceId.startsWith('tag:')

export const getAnnotationEditorReferenceIds = (
    annotationContent: unknown,
): string[] =>
    extractMemexReferenceIdsFromJSONContent(annotationContent).filter(
        (referenceId) => !isCollectionReferenceId(referenceId),
    )

export const mergeReferenceIds = (...referenceIdLists: string[][]): string[] =>
    Array.from(new Set(referenceIdLists.flat()))

export const getAnnotationReferencedContentMeasurementKey = ({
    inlineReferenceIds,
    relatedContentIds,
}: {
    inlineReferenceIds: string[]
    relatedContentIds?: string[]
}): string => {
    const referencedContentIds = Array.from(
        new Set([...inlineReferenceIds, ...(relatedContentIds ?? [])]),
    )
    return referencedContentIds.sort().join('|')
}

export const getAnnotationResultContentReadinessKey = ({
    annotation,
    referencesByContentEntityId,
    query = '',
    viewMode = '',
    suppressedAnnotationReferenceEntityIds,
}: {
    annotation: AnnotationEntity
    referencesByContentEntityId: ExtUIContextType['globalState']['referencesByContentEntityId']
    query?: string
    viewMode?: string
    suppressedAnnotationReferenceEntityIds?: string[]
}): string => {
    const relatedContentIds = getContentEntityReferenceIds(
        referencesByContentEntityId?.[annotation.id]?.contentEntityIds,
    )
    const inlineReferenceIds = mergeReferenceIds(
        relatedContentIds,
        getAnnotationEditorReferenceIds(annotation.content),
    )
    const requiredInlineReferenceIds = inlineReferenceIds.filter(
        (referenceId) => relatedContentIds.includes(referenceId),
    )

    return [
        annotation.id,
        annotation.updated_at ?? '',
        query.trim(),
        viewMode,
        (suppressedAnnotationReferenceEntityIds ?? []).join(','),
        getAnnotationReferencedContentMeasurementKey({
            inlineReferenceIds: requiredInlineReferenceIds,
            relatedContentIds: requiredInlineReferenceIds,
        }),
    ].join('|')
}
