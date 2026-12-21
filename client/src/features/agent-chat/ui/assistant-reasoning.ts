import type {
    ChatMessageEntity,
    LegacyChatMessageEntity,
} from '@app/common/features/page-interactions/types'

/**
 * The reasoning a provider exposed while it wrote a stored assistant answer.
 * The provider runtime stores it as `reasoning` parts next to the answer text.
 */
export function getStoredAssistantReasoning(
    message: ChatMessageEntity,
): string | null {
    if (message.role !== 'assistant') {
        return null
    }

    const reasoning = message.content.parts
        .flatMap((part) =>
            part.type === 'reasoning' && typeof part.text === 'string'
                ? [part.text]
                : [],
        )
        .join('\n\n')
    return reasoning.trim().length > 0 ? reasoning : null
}

/** Stored reasoning keyed by the view message id of its assistant answer. */
export function extractAssistantReasoningByMessageId(
    storedMessages: readonly ChatMessageEntity[],
    viewMessages: readonly LegacyChatMessageEntity[],
): Record<string, string> {
    const reasoningByPersistedId = new Map<string, string>()
    for (const message of storedMessages) {
        const reasoning = getStoredAssistantReasoning(message)
        if (reasoning != null) {
            reasoningByPersistedId.set(message.id, reasoning)
        }
    }

    const reasoningByMessageId: Record<string, string> = {}
    if (reasoningByPersistedId.size === 0) {
        return reasoningByMessageId
    }
    for (const message of viewMessages) {
        const reasoning =
            message.persistedMessageId != null
                ? reasoningByPersistedId.get(message.persistedMessageId)
                : undefined
        if (reasoning != null) {
            reasoningByMessageId[message.id.toString()] = reasoning
        }
    }
    return reasoningByMessageId
}
