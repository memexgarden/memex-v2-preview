import type { JSONContent } from '@app/common/types/tiptap-json-content'

const REFERENCE_ID_ATTR_KEYS = [
    'contentId',
    'content_id',
    'selectorId',
    'selector_id',
    'imageId',
    'image_id',
] as const

const isValidReferenceId = (value: unknown): value is string =>
    typeof value === 'string' && value.trim() !== '' && value !== 'null'

const normalizeReferenceContentIds = (
    referenceContentIds?: string[] | null,
): string[] => {
    const normalizedIds: string[] = []
    const seen = new Set<string>()

    for (const referenceId of referenceContentIds ?? []) {
        if (!isValidReferenceId(referenceId) || seen.has(referenceId)) {
            continue
        }

        seen.add(referenceId)
        normalizedIds.push(referenceId)
    }

    return normalizedIds
}

const traverseContent = (
    content: JSONContent | JSONContent[] | undefined,
    callback: (node: JSONContent) => void,
) => {
    if (!content) {
        return
    }

    if (Array.isArray(content)) {
        for (const child of content) {
            traverseContent(child, callback)
        }
        return
    }

    callback(content)

    if (content.content) {
        traverseContent(content.content, callback)
    }
}

const getMemexReferenceIdsFromNode = (node: JSONContent): string[] => {
    if (
        node.type !== 'memex-reference' ||
        !node.attrs ||
        typeof node.attrs !== 'object'
    ) {
        return []
    }

    const attrs = node.attrs as Record<string, unknown>
    const ids: string[] = []
    const seen = new Set<string>()

    for (const key of REFERENCE_ID_ATTR_KEYS) {
        const value = attrs[key]
        if (!isValidReferenceId(value) || seen.has(value)) {
            continue
        }

        seen.add(value)
        ids.push(value)
    }

    return ids
}

export const extractMemexReferenceIdsFromJSONContent = (
    content: unknown,
): string[] => {
    if (!content || typeof content !== 'object') {
        return []
    }

    const ids: string[] = []
    const seen = new Set<string>()

    traverseContent(content as JSONContent, (node) => {
        const nodeIds = getMemexReferenceIdsFromNode(node)
        for (const id of nodeIds) {
            if (seen.has(id)) {
                continue
            }
            seen.add(id)
            ids.push(id)
        }
    })

    return ids
}

export const getAnnotationReferenceContentIds = (params: {
    annotationContent: unknown
    relatedContentIds?: string[] | null
}): string[] => {
    const relatedContentIds = normalizeReferenceContentIds(
        params.relatedContentIds,
    )
    if (relatedContentIds.length > 0) {
        return relatedContentIds
    }

    return extractMemexReferenceIdsFromJSONContent(params.annotationContent)
}

export const jsonContentHasMemexReferenceId = (
    content: unknown,
    referenceId: string,
): boolean => {
    if (
        !isValidReferenceId(referenceId) ||
        !content ||
        typeof content !== 'object'
    ) {
        return false
    }

    let found = false
    traverseContent(content as JSONContent, (node) => {
        if (found) {
            return
        }

        const nodeIds = getMemexReferenceIdsFromNode(node)
        found = nodeIds.includes(referenceId)
    })

    return found
}

export const findAnnotationTargetReferenceId = (params: {
    annotationContent: unknown
    referenceContentIds?: string[] | null
}): string | undefined => {
    const { annotationContent, referenceContentIds } = params

    if (!referenceContentIds?.length) {
        return undefined
    }

    const contentReferenceIds = new Set(
        extractMemexReferenceIdsFromJSONContent(annotationContent),
    )

    for (const referenceId of referenceContentIds) {
        if (
            isValidReferenceId(referenceId) &&
            !contentReferenceIds.has(referenceId)
        ) {
            return referenceId
        }
    }

    return undefined
}
