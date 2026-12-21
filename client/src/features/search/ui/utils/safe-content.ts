import type {
    AnnotationEntity,
    ChatThreadEntity,
} from '@app/common/features/page-interactions/types'
import { extractTextFromTiptapJSON } from '@app/common/features/annotations/util/extract-text-from-tiptap'
import {
    getChatMessageText,
    isChatMessageConversationVisible,
} from '@app/common/features/ai-chat/utils/chat-thread-messages'
import type { JSONContent } from '@app/common/types/tiptap-json-content'

const EMPTY_DOC: JSONContent = { type: 'doc', content: [] }
const MAX_DEBUG_DEPTH = 4
const MAX_DEBUG_KEYS = 40
const MAX_DEBUG_ARRAY_ITEMS = 40

export const getSafeJsonContent = (content: unknown): JSONContent => {
    if (!content || typeof content !== 'object') {
        return EMPTY_DOC
    }

    const parsedContent = content as JSONContent
    if (Array.isArray(parsedContent.content)) {
        return parsedContent
    }

    return {
        ...parsedContent,
        content: [],
    }
}

export const getAnnotationTitle = (
    annotation: Pick<AnnotationEntity, 'text' | 'content'>,
): string => {
    if (
        typeof annotation.text === 'string' &&
        annotation.text.trim().length > 0
    ) {
        return annotation.text
    }

    const firstNode = getSafeJsonContent(annotation.content).content?.[0] as
        | JSONContent
        | undefined

    if (
        firstNode &&
        typeof firstNode.text === 'string' &&
        firstNode.text.trim()
    ) {
        return firstNode.text
    }

    return 'Annotation'
}

export const getChatThreadPreviewText = (
    chatThread: Partial<Pick<ChatThreadEntity, 'messages'>>,
): string => {
    const firstMessage = chatThread.messages?.find(
        isChatMessageConversationVisible,
    )
    return firstMessage ? getChatMessageText(firstMessage) : ''
}

const toDebugSnapshot = (
    value: unknown,
    options?: {
        depth?: number
        seen?: WeakSet<object>
    },
): unknown => {
    const depth = options?.depth ?? 0
    const seen = options?.seen ?? new WeakSet<object>()

    if (value === null || value === undefined) {
        return value
    }
    if (
        typeof value === 'string' ||
        typeof value === 'number' ||
        typeof value === 'boolean'
    ) {
        return value
    }
    if (typeof value === 'bigint') {
        return value.toString()
    }
    if (typeof value === 'function') {
        return '[Function]'
    }
    if (value instanceof Date) {
        return value.toISOString()
    }
    if (depth >= MAX_DEBUG_DEPTH) {
        return '[MaxDepth]'
    }

    if (typeof value === 'object') {
        if (seen.has(value as object)) {
            return '[Circular]'
        }
        seen.add(value as object)
    }

    if (Array.isArray(value)) {
        const result = value.slice(0, MAX_DEBUG_ARRAY_ITEMS).map((item) =>
            toDebugSnapshot(item, {
                depth: depth + 1,
                seen,
            }),
        )

        if (value.length > MAX_DEBUG_ARRAY_ITEMS) {
            result.push(`[+${value.length - MAX_DEBUG_ARRAY_ITEMS} more items]`)
        }

        return result
    }

    const entries = Object.entries(value as Record<string, unknown>)
    const objectResult: Record<string, unknown> = {}
    for (const [key, entryValue] of entries.slice(0, MAX_DEBUG_KEYS)) {
        objectResult[key] = toDebugSnapshot(entryValue, {
            depth: depth + 1,
            seen,
        })
    }
    if (entries.length > MAX_DEBUG_KEYS) {
        objectResult.__truncated_keys__ = entries.length - MAX_DEBUG_KEYS
    }
    return objectResult
}

export const getEntityDebugString = (entity: unknown): string => {
    try {
        return JSON.stringify(toDebugSnapshot(entity)) ?? ''
    } catch {
        return '[Debug serialization failed]'
    }
}
