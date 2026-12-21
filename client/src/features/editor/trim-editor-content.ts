import type { JSONContent } from '@tiptap/react'

export const trimEditorContent = (doc: JSONContent): JSONContent => {
    if (!doc || !doc.content || !Array.isArray(doc.content)) {
        return doc
    }

    const content = [...doc.content]

    while (content.length > 0) {
        const firstNode = content[0]
        if (firstNode.type === 'paragraph') {
            if (!firstNode.content || firstNode.content.length === 0) {
                content.shift()
                continue
            }
            const textContent = firstNode.content
                .filter((node) => node.type === 'text')
                .map((node) => node.text || '')
                .join('')
            if (textContent.trim() === '') {
                content.shift()
                continue
            }
        }
        break
    }

    while (content.length > 0) {
        const lastNode = content[content.length - 1]
        if (lastNode?.type === 'paragraph') {
            if (!lastNode.content || lastNode.content.length === 0) {
                content.pop()
                continue
            }
            const textContent = lastNode.content
                .filter((node) => node.type === 'text')
                .map((node) => node.text || '')
                .join('')
            if (textContent.trim() === '') {
                content.pop()
                continue
            }
        }
        break
    }

    return { ...doc, content }
}
