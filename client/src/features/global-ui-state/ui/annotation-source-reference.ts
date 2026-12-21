import { extractMemexReferenceIdsFromJSONContent } from '@app/common/features/annotations/util/reference-content-ids'
import type { ContentEntity } from '@app/common/features/page-interactions/types'
import type { JSONContent } from '@tiptap/core'
import { getContentEntityIdentityIds } from './content-entity-cache'

const ANNOTATION_SOURCE_REFERENCE_NODE_TYPES = new Set([
    'memex-reference',
    'memex-block-reference',
])

function getAnnotationSourceReferenceContentId(
    node: JSONContent | undefined,
): string | null {
    if (
        !node ||
        typeof node.type !== 'string' ||
        !ANNOTATION_SOURCE_REFERENCE_NODE_TYPES.has(node.type) ||
        !node.attrs ||
        typeof node.attrs !== 'object'
    ) {
        return null
    }

    const attrs = node.attrs as Record<string, unknown>
    const contentId = attrs.contentId ?? attrs.content_id ?? attrs.selectorId

    return typeof contentId === 'string' && contentId.trim().length > 0
        ? contentId.trim()
        : null
}

export function ensureLeadingAnnotationSourceReference(params: {
    note: JSONContent
    targetContentId: ContentEntity['id']
    targetEntity: ContentEntity | null | undefined
}): JSONContent {
    const targetContentId = params.targetContentId.trim()
    if (!targetContentId) {
        return params.note
    }

    const content = Array.isArray(params.note.content)
        ? params.note.content
        : []
    const targetIds = getContentEntityIdentityIds(
        params.targetEntity,
        targetContentId,
    )
    const existingSourceIndex = content.findIndex((node) => {
        const id = getAnnotationSourceReferenceContentId(node)
        return id != null && targetIds.has(id)
    })

    if (existingSourceIndex === 0) {
        return params.note
    }
    if (
        existingSourceIndex === -1 &&
        getAnnotationSourceReferenceContentId(content[0]) == null &&
        params.targetEntity != null &&
        params.targetEntity.type !== 'annotation'
    ) {
        const [firstReferenceId] = extractMemexReferenceIdsFromJSONContent(
            params.note,
        )
        if (firstReferenceId != null && targetIds.has(firstReferenceId)) {
            return params.note
        }
    }

    const existingSource = content[existingSourceIndex]
    if (existingSource != null) {
        return {
            ...params.note,
            content: [
                existingSource,
                ...content.slice(0, existingSourceIndex),
                ...content.slice(existingSourceIndex + 1),
            ],
        }
    }

    return {
        ...params.note,
        content: [
            {
                type: 'memex-reference',
                attrs: {
                    contentId: targetContentId,
                },
            },
            ...content,
        ],
    }
}
