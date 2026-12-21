import type { ChatThreadEntity } from '@app/common/features/page-interactions/types'

// Re-export types from page-interactions for backward compatibility
export type {
    ChatMessageEntity,
    LegacyChatMessageEntity,
    UnsavedReference,
} from '@app/common/features/page-interactions/types'
export type { SelectorEntity } from '@app/common/features/page-interactions/types'

export type ChatThread = ChatThreadEntity

/** A chat history row: the thread and the title of its first titled reference. */
export type ChatThreadHistoryItem = ChatThread & {
    firstReferenceTitle?: string
    /** The stored created_at, which the next page of the list starts after. */
    historyCursor?: ChatThreadHistoryCursor
}

/** Where a page of the plain chat history list starts. */
export interface ChatThreadHistoryCursor {
    /** created_at as the database returned it, at full precision. */
    createdAt: string
    id: string
}

export interface ChatThreadQueryOptions {
    referenceContentEntityId?: string
    viewIds?: string[]
    /** Page size of the plain list. Search returns up to 1,000 results. */
    limit?: number
    /** The plain list starts after this thread. */
    after?: ChatThreadHistoryCursor
}

export interface ChatThreadSearchHit {
    id: string
    title: string | null
    created_at: number
    updated_at: number
}
