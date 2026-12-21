import type { ChatThreadEntity } from '@app/common/features/page-interactions/types'
import { stripAnyStoredOrPromptReferenceMarkers } from '@app/common/features/ai-chat/utils/reference-tokens'
import {
    getChatMessageOpenRouterText,
    isChatMessageConversationVisible,
} from '@app/common/features/ai-chat/utils/chat-thread-messages'

export function extractChatThreadSelectorText(
    thread: Pick<ChatThreadEntity, 'title' | 'messages'>,
): string {
    const parts: string[] = []

    if (typeof thread.title === 'string' && thread.title.trim().length > 0) {
        parts.push(thread.title.trim())
    }

    for (const message of thread.messages) {
        if (!isChatMessageConversationVisible(message)) {
            continue
        }

        const cleaned = stripAnyStoredOrPromptReferenceMarkers(
            getChatMessageOpenRouterText(message),
        )
        if (cleaned.length > 0) {
            parts.push(cleaned)
        }
    }

    return parts.join('\n\n').trim()
}
