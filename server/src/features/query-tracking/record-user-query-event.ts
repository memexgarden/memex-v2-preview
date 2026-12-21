import type { SearchResultEntity } from '@app/common/features/cloud-functions/services/types'
import type { JSONContent } from '@app/common/types/tiptap-json-content'
import type { Json } from '@app/common/storage/database.types'
import type { FunctionHandlerDeps } from '../../functions/types'
import type { UserQueryEventStorageInput } from './storage'

export type UserQueryEventType = 'search-ai' | 'search-fts' | 'chat-ai'

type SearchResultSnapshot = {
    id: string
    title: string
}

const SEARCH_RESULT_SNAPSHOT_LIMIT = 5

type SearchQueryEventInput = {
    type: 'search-ai' | 'search-fts'
    userId: string
    query?: string
    appliedFilters: unknown
    results: SearchResultEntity[]
    /** The client's id of the search action, already checked to be a UUID. */
    searchRequestId?: string
}

type ChatQueryEventInput = {
    type: 'chat-ai'
    userId: string
    query: string
    chatThreadContentEntityId: string
}

type UserQueryEventInput = SearchQueryEventInput | ChatQueryEventInput

function isObjectRecord(value: unknown): value is Record<string, unknown> {
    return value != null && typeof value === 'object' && !Array.isArray(value)
}

function resolveResultTitle(result: SearchResultEntity): string {
    const metadata = (result as { metadata?: unknown }).metadata
    const metadataTitle = isObjectRecord(metadata) ? metadata.title : undefined
    if (typeof metadataTitle === 'string') {
        const trimmedTitle = metadataTitle.trim()
        if (trimmedTitle.length > 0) {
            return trimmedTitle
        }
    }

    const metadataText = isObjectRecord(metadata) ? metadata.text : undefined
    if (typeof metadataText === 'string') {
        const trimmedText = metadataText.trim()
        if (trimmedText.length > 0) {
            return trimmedText
        }
    }

    const flattenedTitle = (result as { title?: unknown }).title
    if (
        typeof flattenedTitle === 'string' &&
        flattenedTitle.trim().length > 0
    ) {
        return flattenedTitle.trim()
    }

    const flattenedText = (result as { text?: unknown }).text
    return typeof flattenedText === 'string' ? flattenedText.trim() : ''
}

function buildSearchResultSnapshot(
    results: SearchResultEntity[],
): SearchResultSnapshot[] {
    return results
        .filter((result) => typeof result.id === 'string')
        .slice(0, SEARCH_RESULT_SNAPSHOT_LIMIT)
        .map((result) => ({
            id: result.id,
            title: resolveResultTitle(result),
        }))
}

function extractPlainTextFromEditorNode(
    node: JSONContent | JSONContent[] | string | null | undefined,
): string {
    if (!node) {
        return ''
    }
    if (typeof node === 'string') {
        return node
    }
    if (Array.isArray(node)) {
        return node.map(extractPlainTextFromEditorNode).join('')
    }
    if (node.type === 'text') {
        return typeof node.text === 'string' ? node.text : ''
    }
    if (node.type === 'hardBreak') {
        return '\n'
    }
    if (node.type === 'memex-reference') {
        return ''
    }

    const childText = extractPlainTextFromEditorNode(node.content)
    if (node.type === 'paragraph' || node.type === 'heading') {
        return childText.length > 0 ? `${childText}\n` : ''
    }
    return childText
}

export function extractQueryTextFromEditorContent(
    editorContentJson: JSONContent,
): string {
    return extractPlainTextFromEditorNode(editorContentJson)
        .replace(/\s+/g, ' ')
        .trim()
}

export async function recordUserQueryEvent(
    input: UserQueryEventInput,
    deps: Pick<FunctionHandlerDeps, 'storage'>,
): Promise<string | undefined> {
    const query = input.query?.trim() ?? ''
    if (query.length === 0) {
        return undefined
    }

    const payload: UserQueryEventStorageInput =
        input.type === 'chat-ai'
            ? {
                  user_id: input.userId,
                  query,
                  type: input.type,
                  chat_thread_content_entity_id:
                      input.chatThreadContentEntityId,
              }
            : {
                  user_id: input.userId,
                  query,
                  type: input.type,
                  applied_filters: input.appliedFilters as Json,
                  search_result_count: input.results.length,
                  search_result_content_entities: buildSearchResultSnapshot(
                      input.results,
                  ) as Json,
                  ...(input.searchRequestId
                      ? { search_request_id: input.searchRequestId }
                      : {}),
              }

    return deps.storage.queryTracking.createUserQueryEvent(payload)
}
