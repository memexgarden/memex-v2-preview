import {
    type AnnotationEntity,
    type ContentEntity,
    type SaveContentItemInput,
} from './save-content-entity-shared'

import { extractAnnotationRelationshipIdsFromContent } from './extract-annotation-relationship-ids-from-content'
import { isSaveContentUrlInput } from './is-save-content-url-input'

export function getPublicSharedGrantReferenceIdsForSaveRequest(
    payload: SaveContentItemInput,
): string[] {
    if (isSaveContentUrlInput(payload)) {
        return []
    }

    const data = payload.data as Partial<ContentEntity>
    if (data.type === 'annotation') {
        const annotation = data as Partial<AnnotationEntity>
        return [
            ...new Set([
                ...(typeof payload.sourceContentId === 'string'
                    ? [payload.sourceContentId]
                    : []),
                ...extractAnnotationRelationshipIdsFromContent(
                    annotation.content,
                ),
            ]),
        ]
    }

    return [
        ...new Set([
            ...(typeof payload.sourceContentId === 'string'
                ? [payload.sourceContentId]
                : []),
            ...(payload.relatedContentIds ?? []),
        ]),
    ]
}
