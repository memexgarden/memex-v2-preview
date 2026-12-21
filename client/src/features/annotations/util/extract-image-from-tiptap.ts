import type { JSONContent } from '@app/common/types/tiptap-json-content'
import {
    ContentEntity,
    ImageContentEntity,
} from '@app/common/features/page-interactions/types'

function traverseContent(
    content: JSONContent | JSONContent[],
    callback: (node: JSONContent) => void,
) {
    if (Array.isArray(content)) {
        content.forEach((child) => traverseContent(child, callback))
        return
    }

    callback(content)

    if (content.content) {
        traverseContent(content.content, callback)
    }
}

export function extractImageFromTiptapJSON(props: { content: JSONContent }) {
    const { content } = props
    let images: ImageContentEntity['id'][] = []

    traverseContent(content, (node) => {
        if (node.type === 'paragraph') {
            // Collect image content IDs from the paragraph's descendants.
            let paragraphText = ''
            if (node.content) {
                traverseContent(node.content, (childNode) => {
                    if (childNode.type === 'image') {
                        const contentId = childNode.attrs?.contentId
                        if (typeof contentId === 'string') {
                            images.push(contentId)
                        }
                    }
                })
            }
        }
    })

    return images
}
