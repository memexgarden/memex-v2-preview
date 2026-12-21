import type { AIChatState } from '../ai-chat-logic'
import type { JSONContent } from '@tiptap/react'

export function getEditorSearchSegments(content: JSONContent): string[] {
    if (content.type === 'text') return content.text ? [content.text] : []
    return content.content?.flatMap(getEditorSearchSegments) ?? []
}

export function getMessageMarkdown(
    message: AIChatState['messages'][number],
): string {
    const content = message.llmMessage?.content
    if (typeof content === 'string') return content
    return Array.isArray(content)
        ? content
              .flatMap((part) => (part.type === 'text' ? [part.text] : []))
              .join('\n\n')
        : ''
}
