import {
    mapChatThreadMessageSearchChunkIdDeterministic,
    mapContentSearchChunkIdDeterministic,
} from '@app/common/features/page-interactions'
import type { ChatMessageEntity } from '@app/common/features/page-interactions/types'
import {
    getChatMessageText,
    isChatMessageConversationVisible,
    stripAnyStoredOrPromptReferenceMarkers,
} from '@app/common/features/ai-chat'
import {
    SEARCH_CHUNK_STRATEGY_KEY,
    SEARCH_CHUNK_STRATEGY_VERSION,
    type SelectorChunkSpec,
} from './selector-chunks'
import type { PendingEmbedding } from './types'

export type ChatThreadDurableMessage = ChatMessageEntity & {
    sequence?: number
}

export type ChatThreadMessageChunkSeed = {
    chunkRole: PendingEmbedding['type']
    fieldKey: string
    text: string
    itemKey: string
    index: number
    metadata: Record<string, unknown>
}

export function buildChatThreadMessageChunks(
    messages: ChatThreadDurableMessage[],
): ChatThreadMessageChunkSeed[] {
    return messages.flatMap((message) => {
        if (!isChatMessageConversationVisible(message)) {
            return []
        }

        const text = stripAnyStoredOrPromptReferenceMarkers(
            getChatMessageText(message),
        ).trim()
        if (text.length === 0) {
            return []
        }

        const hasSequence =
            typeof message.sequence === 'number' &&
            Number.isInteger(message.sequence) &&
            message.sequence >= 0
        const partIndex = 0

        return [
            {
                chunkRole: `message-${message.id}` as PendingEmbedding['type'],
                fieldKey: 'message',
                text,
                itemKey: hasSequence
                    ? `message-seq-${message.sequence}`
                    : `message-${message.id}`,
                index: partIndex,
                metadata: {
                    message_id: message.id,
                    message_role: message.role,
                    ...(hasSequence
                        ? {
                              message_sequence: message.sequence,
                              message_part_index: partIndex,
                          }
                        : {}),
                },
            },
        ]
    })
}

export async function resolveChatThreadChunkIdentity(params: {
    contentEntityId: string
    chunk: SelectorChunkSpec
    messageOrdinal: number
}): Promise<{ ordinal: number; searchChunkId: string }> {
    const { contentEntityId, chunk, messageOrdinal } = params

    if (chunk.selectorType === 'title') {
        return {
            ordinal: 0,
            searchChunkId: await mapContentSearchChunkIdDeterministic({
                contentEntityId,
                strategyKey: SEARCH_CHUNK_STRATEGY_KEY,
                strategyVersion: SEARCH_CHUNK_STRATEGY_VERSION,
                chunkKind: 'title',
                ordinal: 0,
            }),
        }
    }

    const messageSequence = chunk.metadata?.message_sequence
    const partIndex =
        typeof chunk.metadata?.message_part_index === 'number' &&
        Number.isInteger(chunk.metadata.message_part_index) &&
        chunk.metadata.message_part_index >= 0
            ? chunk.metadata.message_part_index
            : 0

    if (
        typeof messageSequence === 'number' &&
        Number.isInteger(messageSequence) &&
        messageSequence >= 0
    ) {
        return {
            ordinal: messageOrdinal,
            searchChunkId: await mapChatThreadMessageSearchChunkIdDeterministic(
                {
                    contentEntityId,
                    strategyKey: SEARCH_CHUNK_STRATEGY_KEY,
                    strategyVersion: SEARCH_CHUNK_STRATEGY_VERSION,
                    messageSequence,
                    partIndex,
                },
            ),
        }
    }

    return {
        ordinal: messageOrdinal,
        searchChunkId: await mapContentSearchChunkIdDeterministic({
            contentEntityId,
            strategyKey: SEARCH_CHUNK_STRATEGY_KEY,
            strategyVersion: SEARCH_CHUNK_STRATEGY_VERSION,
            chunkKind: chunk.selectorType,
            ordinal: messageOrdinal,
        }),
    }
}
