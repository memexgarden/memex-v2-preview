import type { ContentEntity } from '@app/common/features/page-interactions/types'
import type {
    ChatThreadHistoryCursor,
    ChatThreadHistoryItem,
} from '@app/common/features/ai-chat/storage/types'
import {
    CHAT_THREAD_MESSAGE_SCHEMA_VERSION,
    createChatThreadAgentState,
} from '@app/common/features/ai-chat/utils/chat-thread-messages'
import {
    isContentEntityLike,
    isYoutubeSelectorType,
} from './ai-chat-storage-mappers'

export function toThreadHistoryListItem(params: {
    userId: string
    id: string
    title?: string | null
    createdAt?: number
    updatedAt?: number
    firstReferenceTitle?: string | null
    historyCursor?: ChatThreadHistoryCursor
}): ChatThreadHistoryItem {
    return {
        id: params.id,
        type: 'chatThread',
        user_id: params.userId,
        title: params.title ?? undefined,
        message_schema_version: CHAT_THREAD_MESSAGE_SCHEMA_VERSION,
        messages: [],
        agent_state: createChatThreadAgentState(),
        created_at: params.createdAt ?? 0,
        updated_at: params.updatedAt ?? 0,
        firstReferenceTitle: params.firstReferenceTitle ?? undefined,
        historyCursor: params.historyCursor,
    }
}

export function flattenYoutubeSelectorTargets(
    entities: ContentEntity[],
): ContentEntity[] {
    const entitiesById = new Map<string, ContentEntity>()
    const orderedIds: string[] = []

    const upsertEntity = (entity: ContentEntity) => {
        if (!entitiesById.has(entity.id)) {
            orderedIds.push(entity.id)
        }
        entitiesById.set(entity.id, entity)
    }

    for (const entity of entities) {
        upsertEntity(entity)
    }

    for (const entity of entities) {
        if (entity.type !== 'selector') {
            continue
        }

        const selector = entity as ContentEntity & {
            selector_type?: unknown
            target_id?: unknown
            target_entity?: unknown
        }

        if (!isYoutubeSelectorType(selector.selector_type)) {
            continue
        }

        const cleanedSelector = { ...selector } as Record<string, unknown>
        const nestedTarget = cleanedSelector.target_entity
        delete cleanedSelector.target_entity
        upsertEntity(cleanedSelector as unknown as ContentEntity)

        const targetId =
            typeof selector.target_id === 'string' ? selector.target_id : null

        if (targetId && entitiesById.has(targetId)) {
            continue
        }

        if (!nestedTarget || typeof nestedTarget !== 'object') {
            continue
        }

        if (!isContentEntityLike(nestedTarget)) {
            continue
        }

        const fallbackTarget = nestedTarget as ContentEntity
        if (targetId && fallbackTarget.id !== targetId) {
            continue
        }

        upsertEntity(fallbackTarget)
    }

    return orderedIds
        .map((id) => entitiesById.get(id))
        .filter((entity): entity is ContentEntity => entity != null)
}

export function dedupeEntitiesById(entities: ContentEntity[]): ContentEntity[] {
    const deduped = new Map<string, ContentEntity>()
    const orderedIds: string[] = []

    for (const entity of entities) {
        if (!deduped.has(entity.id)) {
            orderedIds.push(entity.id)
        }
        deduped.set(entity.id, entity)
    }

    return orderedIds
        .map((id) => deduped.get(id))
        .filter((entity): entity is ContentEntity => entity != null)
}
