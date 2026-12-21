import type { JSONContent } from '@app/common/types/tiptap-json-content'

export {
    extractMemexReferenceIdsFromJSONContent,
    findAnnotationTargetReferenceId,
    getAnnotationReferenceContentIds,
    jsonContentHasMemexReferenceId,
} from '@app/common/utils/reference-content-ids'

export const VIEW_REFERENCE_PREFIX = 'view:'
export const TAG_REFERENCE_PREFIX = 'tag:'

export const createTagReferenceId = (tagId: string): string =>
    `${TAG_REFERENCE_PREFIX}${tagId}`

export const parsePrefixedReferenceId = (
    referenceId: string,
    prefix: string,
): string | null => {
    if (!referenceId.startsWith(prefix)) {
        return null
    }

    const id = referenceId.slice(prefix.length).trim()
    return id.length > 0 ? id : null
}

function traverseTextContent(
    content: JSONContent | JSONContent[],
    callback: (node: JSONContent) => void,
) {
    if (Array.isArray(content)) {
        content.forEach((child) => traverseTextContent(child, callback))
        return
    }

    callback(content)

    if (content.content) {
        traverseTextContent(content.content, callback)
    }
}

function extractTextFromNode(
    content: JSONContent | JSONContent[] | undefined,
): string {
    if (!content) {
        return ''
    }

    let textContent = ''

    traverseTextContent(content, (node) => {
        if (node.type === 'text' && typeof node.text === 'string') {
            textContent += node.text
        }
    })

    return textContent
}

export function extractTextFromTiptapJSON(props: { content: JSONContent }) {
    return extractTextFromNode(props.content)
}

export function extractParagraphTextChunksFromTiptapJSON(props: {
    content: JSONContent
}): Array<{
    index: number
    text: string
    elementType: 'paragraph'
}> {
    const chunks: Array<{
        index: number
        text: string
        elementType: 'paragraph'
    }> = []

    traverseTextContent(props.content, (node) => {
        if (node.type !== 'paragraph') {
            return
        }

        const text = extractTextFromNode(node).trim()
        if (text.length === 0) {
            return
        }

        chunks.push({
            index: chunks.length,
            text,
            elementType: 'paragraph',
        })
    })

    return chunks
}
