import type {
    ChatMessageEntity,
    LegacyChatMessageEntity,
} from '@app/common/features/page-interactions/types'
import {
    getChatMessageMemexMetadata,
    getChatMessageText,
} from '@app/common/features/ai-chat/utils/chat-thread-messages'

/**
 * A message the user sent into a running reply (a steer). The provider runtime
 * stores it as a `user_message` event of that run, not as a conversation
 * message, so it is shown inside the reply it steered, as in T3 Code.
 */
export interface SteeredMessage {
    id: string
    text: string
}

/** Stored steers keyed by the view message id of the reply they steered. */
export function extractSteeredMessagesByMessageId(
    storedMessages: readonly ChatMessageEntity[],
    viewMessages: readonly LegacyChatMessageEntity[],
): Record<string, SteeredMessage[]> {
    const steersByRunId = new Map<string, SteeredMessage[]>()
    const runIdByAssistantId = new Map<string, string>()
    for (const message of storedMessages) {
        const metadata = getChatMessageMemexMetadata(message)
        const runId = metadata?.agent_run_id
        if (!runId) continue
        if (message.role === 'assistant') {
            runIdByAssistantId.set(message.id, runId)
            continue
        }
        if (message.role !== 'signal' || metadata.event_type !== 'user_message')
            continue
        const text = getChatMessageText(message).trim()
        if (!text) continue
        steersByRunId.set(runId, [
            ...(steersByRunId.get(runId) ?? []),
            { id: message.id, text },
        ])
    }

    const steersByMessageId: Record<string, SteeredMessage[]> = {}
    if (steersByRunId.size === 0) return steersByMessageId
    for (const message of viewMessages) {
        const runId =
            message.persistedMessageId != null
                ? runIdByAssistantId.get(message.persistedMessageId)
                : undefined
        const steers = runId ? steersByRunId.get(runId) : undefined
        if (steers) steersByMessageId[message.id.toString()] = steers
    }
    return steersByMessageId
}
