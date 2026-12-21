import type { JSONContent } from '@tiptap/core'
import type { OpenRouterMessage } from '@app/common/features/ai-chat/types'
import type {
    ContentEntity,
    LegacyChatMessageEntity as ChatMessageEntity,
} from '@app/common/features/page-interactions/types'
import { extractStoredReferenceIds } from '@app/common/features/ai-chat/utils/reference-tokens'
import {
    getEntityLookupIds,
    type ContentEntityWithRuntimeAliases,
} from '../utils/reference-counters'

const APPROX_CHARS_PER_TOKEN = 4
const MIN_RESPONSE_TOKEN_RESERVE = 1024
const RESPONSE_TOKEN_RESERVE_RATIO = 0.1
export const INSUFFICIENT_CREDITS_ERROR_CODE = 'INSUFFICIENT_CREDITS'

export function initializeCopyMenuStates(
    messages: ChatMessageEntity[],
): Record<string, boolean> {
    const isCopyMenuOpen: Record<string, boolean> = {}
    for (const message of messages) {
        isCopyMenuOpen[message.id] = false
    }
    return isCopyMenuOpen
}

export function initializeTagPickerStates(
    messages: ChatMessageEntity[],
): Record<string, boolean> {
    const isTagPickerOpen: Record<string, boolean> = {}
    for (const message of messages) {
        isTagPickerOpen[message.id] = false
    }
    return isTagPickerOpen
}

export function initializeSearchStates(
    messages: ChatMessageEntity[],
): Record<string, boolean> {
    const isSearchOpen: Record<string, boolean> = {}
    for (const message of messages) {
        isSearchOpen[message.id] = false
    }
    return isSearchOpen
}

export function initializeEditModes(
    messages: ChatMessageEntity[],
): Record<string, 'edit' | 'view'> {
    const editModes: Record<string, 'edit' | 'view'> = {}
    const lastMessageIndex = messages.length - 1

    for (let i = 0; i < messages.length; i++) {
        const message = messages[i]
        const isLastMessage = i === lastMessageIndex
        if (message.llmMessage != null) {
            editModes[message.id] = 'view'
            continue
        }

        if (isLastMessage) {
            editModes[message.id] = 'edit'
        } else {
            editModes[message.id] = 'view'
        }
    }

    return editModes
}

export function getInitialReferenceCounter(
    referenceMap: Record<ContentEntity['id'], number>,
): number {
    const maxReferenceCounter = Object.values(referenceMap).reduce(
        (max, value) => (Number.isFinite(value) ? Math.max(max, value) : max),
        0,
    )

    return Math.max(1, maxReferenceCounter)
}

export function getRuntimeReferenceIdForEntity(
    entity: ContentEntity,
): ContentEntity['id'] {
    const entityWithAliases = entity as ContentEntityWithRuntimeAliases
    return typeof entityWithAliases.content_id === 'string' &&
        entityWithAliases.content_id.trim().length > 0
        ? entityWithAliases.content_id
        : entity.id
}

export function dedupeContentEntitiesById(
    entities: ContentEntity[],
): ContentEntity[] {
    const entityById = new Map<ContentEntity['id'], ContentEntity>()
    for (const entity of entities) {
        entityById.set(entity.id, entity)
    }
    return Array.from(entityById.values())
}

export function resolveLoadedThreadReferences(params: {
    references: ContentEntity[]
}): {
    allReferences: ContentEntity[]
    existingReferenceIds: ContentEntity['id'][]
} {
    const allReferences = dedupeContentEntitiesById(params.references)
    const existingReferenceIds = [
        ...new Set(
            allReferences.flatMap((entity) => getEntityLookupIds(entity)),
        ),
    ]

    return {
        allReferences,
        existingReferenceIds,
    }
}

export function extractStoredReferenceIdsFromOpenRouterContent(
    content: OpenRouterMessage['content'] | undefined,
): ContentEntity['id'][] {
    const orderedIds: ContentEntity['id'][] = []
    const addId = (id: string) => {
        if (id.trim().length > 0) {
            orderedIds.push(id)
        }
    }
    const addIdsFromText = (text: string) => {
        for (const contentId of extractStoredReferenceIds(text)) {
            addId(contentId)
        }
    }

    if (typeof content === 'string') {
        addIdsFromText(content)
        return orderedIds
    }

    if (!Array.isArray(content)) {
        return orderedIds
    }

    for (const part of content) {
        if (part?.type === 'text' && typeof part.text === 'string') {
            addIdsFromText(part.text)
        }
    }

    return orderedIds
}

export function deriveReferenceMap(params: {
    references?: ContentEntity[]
    messages: ChatMessageEntity[]
}): Record<ContentEntity['id'], number> {
    const orderedReferenceIds: ContentEntity['id'][] = []
    const seenReferenceIds = new Set<ContentEntity['id']>()
    const pushReferenceId = (referenceId: ContentEntity['id']) => {
        if (
            typeof referenceId !== 'string' ||
            referenceId.trim().length === 0 ||
            seenReferenceIds.has(referenceId)
        ) {
            return
        }

        seenReferenceIds.add(referenceId)
        orderedReferenceIds.push(referenceId)
    }

    for (const message of params.messages) {
        for (const contentId of extractStoredReferenceIdsFromOpenRouterContent(
            message.llmMessage?.content,
        )) {
            pushReferenceId(contentId)
        }
    }

    for (const reference of params.references ?? []) {
        pushReferenceId(getRuntimeReferenceIdForEntity(reference))
    }

    const nextMap: Record<ContentEntity['id'], number> = {}
    let nextCounter = 1
    for (const referenceId of orderedReferenceIds) {
        nextMap[referenceId] = nextCounter
        nextCounter += 1
    }

    return nextMap
}

export function hasMeaningfulEditorContent(
    content: JSONContent | null | undefined,
): boolean {
    if (!content) {
        return false
    }

    return hasMeaningfulEditorNode(content)
}

export function hasMeaningfulEditorNode(
    node: JSONContent | JSONContent[] | string | null | undefined,
): boolean {
    if (!node) {
        return false
    }

    if (typeof node === 'string') {
        return node.trim().length > 0
    }

    if (Array.isArray(node)) {
        return node.some((child) => hasMeaningfulEditorNode(child))
    }

    if (node.type === 'text') {
        return typeof node.text === 'string' && node.text.trim().length > 0
    }

    if (node.type === 'mention') {
        return true
    }

    if (
        node.type === 'memex-reference' ||
        node.type === 'memex-inline-reference' ||
        node.type === 'memex-block-reference'
    ) {
        return true
    }

    return hasMeaningfulEditorNode(node.content)
}

export function ensureTrailingDraftMessage(
    messages: ChatMessageEntity[],
): ChatMessageEntity[] {
    const hasTrailingDraft = messages[messages.length - 1]?.llmMessage == null

    if (hasTrailingDraft) {
        return messages
    }

    return [
        ...messages,
        {
            id:
                messages.reduce((maxId, message) => {
                    return Math.max(maxId, Number(message.id))
                }, 0) + 1,
            content: { type: 'doc', content: [] },
        },
    ]
}

export function extractPlainTextFromEditorNode(
    node: JSONContent | JSONContent[] | string | null | undefined,
): string {
    if (!node) {
        return ''
    }

    if (typeof node === 'string') {
        return node
    }

    if (Array.isArray(node)) {
        return node
            .map((child) => extractPlainTextFromEditorNode(child))
            .join('')
    }

    if (node.type === 'text') {
        return typeof node.text === 'string' ? node.text : ''
    }

    if (node.type === 'hardBreak') {
        return '\n'
    }

    const childText = extractPlainTextFromEditorNode(node.content)
    if (node.type === 'paragraph' || node.type === 'heading') {
        return childText.length > 0 ? `${childText}\n` : ''
    }

    return childText
}

export function editorNodeHasStructuredReferences(
    node: JSONContent | JSONContent[] | string | null | undefined,
): boolean {
    if (!node || typeof node === 'string') {
        return false
    }

    if (Array.isArray(node)) {
        return node.some((child) => editorNodeHasStructuredReferences(child))
    }

    if (
        node.type === 'mention' ||
        node.type === 'memex-reference' ||
        node.type === 'memex-inline-reference' ||
        node.type === 'memex-block-reference'
    ) {
        return true
    }

    return editorNodeHasStructuredReferences(node.content)
}

export function estimateContentTextTokens(content: string): number {
    return Math.ceil(content.length / APPROX_CHARS_PER_TOKEN)
}

export function estimateOpenRouterMessageTokens(
    messages: OpenRouterMessage[],
): number {
    let tokenEstimate = 0

    for (const message of messages) {
        tokenEstimate += estimateContentTextTokens(message.role) + 6

        if (typeof message.content === 'string') {
            tokenEstimate += estimateContentTextTokens(message.content)
            continue
        }

        for (const part of message.content) {
            if (part.type === 'text') {
                tokenEstimate += estimateContentTextTokens(part.text)
                continue
            }

            if (part.type === 'image_url') {
                tokenEstimate += 1024
                continue
            }

            if (part.type === 'file') {
                tokenEstimate += estimateContentTextTokens(part.file.filename)
                tokenEstimate += estimateContentTextTokens(part.file.file_data)
            }
        }
    }

    return tokenEstimate
}

export function getPromptTokenBudget(contextWindowTokens: number): number {
    const reservedForResponse = Math.max(
        MIN_RESPONSE_TOKEN_RESERVE,
        Math.floor(contextWindowTokens * RESPONSE_TOKEN_RESERVE_RATIO),
    )
    return Math.max(1, contextWindowTokens - reservedForResponse)
}

export function isMemexCreditError(
    errorText: string,
    errorCode: unknown,
): boolean {
    return (
        errorCode === INSUFFICIENT_CREDITS_ERROR_CODE ||
        errorCode === 'resource-exhausted' ||
        errorCode === 'functions/resource-exhausted' ||
        errorText.toLowerCase().includes('insufficient credits') ||
        errorText.toLowerCase().includes('insufficient usage balance') ||
        errorText.toLowerCase().includes('start a memex subscription')
    )
}

export function isUserOpenRouterCreditError(errorText: string): boolean {
    return errorText
        .toLowerCase()
        .includes('your openrouter key is out of credits')
}

export function escapeHtml(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
}

export function convertPromptTextToHtml(text: string): string {
    const blocks = text
        .split(/\n+/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0)

    if (blocks.length === 0) {
        return ''
    }

    return blocks.map((block) => `<p>${escapeHtml(block)}</p>`).join('')
}

export function getTextContent(content: JSONContent | string): string {
    if (typeof content === 'string') {
        // If HTML string, strip tags for simple text representation?
        // Or return as is?
        // Assistant messages are usually HTML (from TipTap).
        // But LLM expects text?
        // If it's HTML, we should probably strip tags or convert to Markdown.
        // For now, let's strip tags using DOMParser.
        const parser = new DOMParser()
        const doc = parser.parseFromString(content, 'text/html')
        return doc.body.textContent || ''
    }
    let text = ''
    const traverse = (node: JSONContent) => {
        if (node.type === 'text') {
            text += node.text
        } else if (node.type === 'mention' && node.attrs?.id) {
            text += `[${node.attrs.id}]`
        } else if (node.type === 'mention' && node.attrs?.url) {
            text += `[${node.attrs.label}]`
        } else if (node.content) {
            node.content.forEach(traverse)
        }
    }
    content.content?.forEach(traverse)
    return text.trim()
}
