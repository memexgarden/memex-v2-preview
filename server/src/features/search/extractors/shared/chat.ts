import type { ChatMessageEntity } from '@app/common/features/page-interactions/types'
import {
    getChatMessageText,
    isChatMessageConversationVisible,
} from '@app/common/features/ai-chat/utils/chat-thread-messages'
import { joinNonEmptyParts, toTrimmedString } from './scalar'

export function extractChatThreadFtsText(row: Record<string, unknown>): string {
    return toTrimmedString(row.title)
}

export function extractChatThreadFallbackEmbedText(
    row: Record<string, unknown>,
): string {
    return toTrimmedString(row.title)
}

export function extractChatThreadEmbeddingTexts(messages: unknown): string[] {
    const texts: string[] = []

    if (!Array.isArray(messages)) {
        return texts
    }

    for (const value of messages) {
        if (
            value == null ||
            typeof value !== 'object' ||
            Array.isArray(value)
        ) {
            continue
        }
        const msg = value as ChatMessageEntity
        if (!isChatMessageConversationVisible(msg)) {
            continue
        }

        const text = getChatMessageText(msg)
        if (msg.role === 'user') {
            if (text.trim()) texts.push(text.trim())
        } else {
            texts.push(
                ...text
                    .split('\n')
                    .map((line) => line.trim())
                    .filter(Boolean),
            )
        }
    }

    return texts
}
