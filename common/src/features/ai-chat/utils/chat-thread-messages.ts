import { extractTextFromTiptapJSON } from '@app/common/features/annotations/util/extract-text-from-tiptap'
import type {
    ChatMessageEntity,
    ChatMessageMemexMetadata,
    ChatMessagePart,
    ChatMessageRole,
    ChatMessageType,
    LegacyChatMessageEntity,
} from '@app/common/features/page-interactions/types'
import type { JSONContent } from '@app/common/types/tiptap-json-content'
import { getChatMessageMemexMetadata, type OpenRouterMessage } from '../types'

export {
    createChatThreadAgentState,
    getChatMessageMemexMetadata,
    isChatMessageConversationVisible,
} from '../types'

export const CHAT_THREAD_MESSAGE_SCHEMA_VERSION = 2 as const

const TOOL_RESULT_STATES = new Set([
    'result',
    'output-available',
    'output-error',
    'output-denied',
])
const CHAT_MESSAGE_ROLES = new Set<ChatMessageRole>([
    'user',
    'assistant',
    'system',
    'signal',
])
const CHAT_MESSAGE_TYPES = new Set<ChatMessageType>([
    'text',
    'tool-call',
    'tool-result',
    'reasoning',
    'source',
    'signal',
])

export const isChatMessageRecord = (
    value: unknown,
): value is Record<string, unknown> =>
    value != null && typeof value === 'object' && !Array.isArray(value)

export const isChatMessageToolResultState = (value: unknown): boolean =>
    typeof value === 'string' && TOOL_RESULT_STATES.has(value)

const getToolInvocationState = (part: ChatMessagePart): string | undefined => {
    const toolInvocation = part.toolInvocation
    if (!isChatMessageRecord(toolInvocation)) {
        return undefined
    }

    return typeof toolInvocation.state === 'string'
        ? toolInvocation.state
        : undefined
}

export function deriveChatMessageType(
    parts: ChatMessagePart[],
    role: ChatMessageRole,
): ChatMessageType {
    if (role === 'signal') {
        return 'signal'
    }

    const toolInvocationParts = parts.filter(
        (part) => part.type === 'tool-invocation',
    )
    if (toolInvocationParts.length > 0) {
        return toolInvocationParts.every((part) => {
            const state = getToolInvocationState(part)
            return isChatMessageToolResultState(state)
        })
            ? 'tool-result'
            : 'tool-call'
    }

    if (parts.some((part) => part.type === 'text')) {
        return 'text'
    }

    if (parts.some((part) => part.type === 'reasoning')) {
        return 'reasoning'
    }

    if (
        parts.some(
            (part) =>
                part.type === 'source' ||
                part.type === 'source-url' ||
                part.type === 'source-document',
        )
    ) {
        return 'source'
    }

    return 'text'
}

export function createLegacyChatMessageId(
    threadId: string,
    legacyMessageId: number,
): string {
    return `chat:${threadId}:legacy-message:${legacyMessageId}`
}

function getOpenRouterText(content: OpenRouterMessage['content']): string {
    if (typeof content === 'string') {
        return content
    }

    return content
        .filter(
            (
                part,
            ): part is Extract<(typeof content)[number], { type: 'text' }> =>
                part.type === 'text',
        )
        .map((part) => part.text)
        .join('\n\n')
}

function convertOpenRouterContentToParts(
    content: OpenRouterMessage['content'],
): ChatMessagePart[] {
    if (typeof content === 'string') {
        return content.length > 0 ? [{ type: 'text', text: content }] : []
    }

    return content.map((part): ChatMessagePart => {
        if (part.type === 'text') {
            return { type: 'text', text: part.text }
        }

        if (part.type === 'image_url') {
            return {
                type: 'file',
                mimeType: 'image/*',
                data: part.image_url.url,
            }
        }

        return {
            type: 'file',
            mimeType: 'application/octet-stream',
            data: part.file.file_data,
            filename: part.file.filename,
        }
    })
}

function hasMeaningfulEditorContent(content: JSONContent): boolean {
    if (typeof content.text === 'string' && content.text.trim().length > 0) {
        return true
    }

    if (
        typeof content.type === 'string' &&
        !['doc', 'paragraph', 'text', 'hardBreak'].includes(content.type)
    ) {
        return true
    }

    return (content.content ?? []).some(hasMeaningfulEditorContent)
}

function getLegacyMessageParts(
    message: LegacyChatMessageEntity,
): ChatMessagePart[] {
    if (message.llmMessage) {
        return convertOpenRouterContentToParts(message.llmMessage.content)
    }

    const editorText = extractTextFromTiptapJSON({
        content: message.content,
    }).trim()
    return editorText.length > 0 ? [{ type: 'text', text: editorText }] : []
}

function getLegacyMessageCreatedAt(params: {
    threadCreatedAt?: number
    messageIndex: number
}): string {
    const persistedTimestamp =
        typeof params.threadCreatedAt === 'number' &&
        Number.isFinite(params.threadCreatedAt)
            ? params.threadCreatedAt
            : 0
    const baseTimestamp =
        persistedTimestamp !== 0 &&
        Math.abs(persistedTimestamp) < 100_000_000_000
            ? persistedTimestamp * 1000
            : persistedTimestamp

    return new Date(baseTimestamp + params.messageIndex).toISOString()
}

export function convertLegacyChatMessage(params: {
    threadId: string
    message: LegacyChatMessageEntity
    messageIndex: number
    threadCreatedAt?: number
    resourceId?: string
}): ChatMessageEntity {
    const { message } = params
    const role = message.llmMessage?.role ?? 'user'
    const parts = getLegacyMessageParts(message)
    const memexMetadata: ChatMessageMemexMetadata = {
        legacy_message_id: message.id,
        editor_content: message.content,
        llm_message: message.llmMessage,
        ai_run: message.aiRun,
        error: message.error,
        error_code: message.errorCode,
        draft: message.llmMessage == null,
        visibility: message.llmMessage == null ? 'internal' : 'conversation',
    }

    return {
        id: createLegacyChatMessageId(params.threadId, message.id),
        role,
        type: deriveChatMessageType(parts, role),
        createdAt: getLegacyMessageCreatedAt(params),
        threadId: params.threadId,
        resourceId: params.resourceId,
        content: {
            format: 2,
            parts,
            metadata: {
                memex: memexMetadata,
            },
        },
    }
}

export function convertLegacyChatMessages(params: {
    threadId: string
    messages: LegacyChatMessageEntity[]
    threadCreatedAt?: number
    resourceId?: string
    dropEmptyTrailingDraft?: boolean
}): ChatMessageEntity[] {
    const messages =
        params.dropEmptyTrailingDraft !== false &&
        params.messages.length > 0 &&
        params.messages.at(-1)?.llmMessage == null &&
        !hasMeaningfulEditorContent(params.messages.at(-1)!.content)
            ? params.messages.slice(0, -1)
            : params.messages

    return messages.map((message, messageIndex) =>
        convertLegacyChatMessage({
            threadId: params.threadId,
            message,
            messageIndex,
            threadCreatedAt: params.threadCreatedAt,
            resourceId: params.resourceId,
        }),
    )
}

export function isChatMessageEntity(
    value: unknown,
): value is ChatMessageEntity {
    if (!isChatMessageRecord(value) || !isChatMessageRecord(value.content)) {
        return false
    }

    return (
        typeof value.id === 'string' &&
        CHAT_MESSAGE_ROLES.has(value.role as ChatMessageRole) &&
        CHAT_MESSAGE_TYPES.has(value.type as ChatMessageType) &&
        typeof value.createdAt === 'string' &&
        value.content.format === CHAT_THREAD_MESSAGE_SCHEMA_VERSION &&
        Array.isArray(value.content.parts)
    )
}

export function isLegacyChatMessageEntity(
    value: unknown,
): value is LegacyChatMessageEntity {
    return (
        isChatMessageRecord(value) &&
        typeof value.id === 'number' &&
        Number.isFinite(value.id) &&
        isChatMessageRecord(value.content) &&
        value.content.format !== CHAT_THREAD_MESSAGE_SCHEMA_VERSION
    )
}

export function getChatMessageText(message: ChatMessageEntity): string {
    return message.content.parts
        .map((part) => {
            if (part.type === 'text' && typeof part.text === 'string') {
                return part.text
            }
            return ''
        })
        .filter((text) => text.length > 0)
        .join('\n\n')
}

export function getChatMessageEditorContent(
    message: ChatMessageEntity,
): JSONContent | undefined {
    return getChatMessageMemexMetadata(message)?.editor_content
}

export function getChatMessageOpenRouterMessage(
    message: ChatMessageEntity,
): OpenRouterMessage | undefined {
    return getChatMessageMemexMetadata(message)?.llm_message
}

export function getChatMessageOpenRouterText(
    message: ChatMessageEntity,
): string {
    const openRouterMessage = getChatMessageOpenRouterMessage(message)
    return openRouterMessage
        ? getOpenRouterText(openRouterMessage.content)
        : getChatMessageText(message)
}
