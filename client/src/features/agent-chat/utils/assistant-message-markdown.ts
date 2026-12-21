import type { OpenRouterContentPart } from '@app/common/features/ai-chat/types'
import {
    getChatMessageOpenRouterText,
    isChatMessageEntity,
    isChatMessageConversationVisible,
} from '@app/common/features/ai-chat/utils/chat-thread-messages'
import type {
    ChatMessageEntity,
    LegacyChatMessageEntity,
} from '@app/common/features/page-interactions/types'

type AssistantMessageLike =
    | ChatMessageEntity
    | Pick<LegacyChatMessageEntity, 'llmMessage'>

export function extractAssistantMessageMarkdown(
    message: AssistantMessageLike,
): string | null {
    if (isChatMessageEntity(message)) {
        if (
            message.role !== 'assistant' ||
            !isChatMessageConversationVisible(message)
        ) {
            return null
        }

        const text = getChatMessageOpenRouterText(message)
        return text.trim().length > 0 ? text : null
    }

    if (message.llmMessage?.role !== 'assistant') {
        return null
    }

    const content = message.llmMessage.content
    if (typeof content === 'string') {
        return content.trim().length > 0 ? content : null
    }

    if (!Array.isArray(content)) {
        return null
    }

    const text = content
        .filter(
            (part): part is Extract<OpenRouterContentPart, { type: 'text' }> =>
                part?.type === 'text' && typeof part.text === 'string',
        )
        .map((part) => part.text)
        .join('\n\n')

    return text.trim().length > 0 ? text : null
}
