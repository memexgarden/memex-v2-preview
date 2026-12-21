import type {
    ChatGPTContentEntity,
    ClaudeContentEntity,
    ContentEntity,
    PageEntity,
    SubstackPostEntity,
} from '../types'
import { extractTextFromHtml } from '../../../utils/html-utils'
import { normalizePublishedAt } from './normalize-published-at'

export type NormalizeWebContentEntityOptions = {
    includeHtml?: boolean
    includeFullText?: boolean
}

const clampExcessiveLineBreaks = (text: string): string =>
    text.replace(/\n{4,}/g, '\n\n\n')

export function normalizeWebContentEntity<T extends ContentEntity>(
    entity: T,
    options: NormalizeWebContentEntityOptions = {},
): T {
    if (
        entity.type !== 'web' &&
        entity.type !== 'substack' &&
        entity.type !== 'chatgpt' &&
        entity.type !== 'claude'
    ) {
        return entity
    }

    const pageEntity = {
        ...(entity as
            | PageEntity
            | SubstackPostEntity
            | ChatGPTContentEntity
            | ClaudeContentEntity),
    }
    const html =
        typeof pageEntity.html === 'string' && pageEntity.html.trim().length > 0
            ? pageEntity.html
            : undefined
    const normalizedPublishedAt = normalizePublishedAt(pageEntity.published_at)

    if (normalizedPublishedAt != null) {
        pageEntity.published_at = normalizedPublishedAt
    }

    delete (
        pageEntity as Partial<
            | PageEntity
            | SubstackPostEntity
            | ChatGPTContentEntity
            | ClaudeContentEntity
        > & {
            date?: unknown
        }
    ).date
    // Full text is derived from the HTML when it was loaded. Without HTML, a
    // `full_text` here was loaded from its own stored body and stays.
    if (html || options.includeFullText === false) {
        delete (
            pageEntity as Partial<
                | PageEntity
                | SubstackPostEntity
                | ChatGPTContentEntity
                | ClaudeContentEntity
            >
        ).full_text
    }

    if (options.includeFullText !== false && html) {
        const fullText = clampExcessiveLineBreaks(
            extractTextFromHtml(html),
        ).trim()
        if (fullText.length > 0) {
            pageEntity.full_text = fullText
        }
    }

    if (!options.includeHtml) {
        delete (
            pageEntity as Partial<
                PageEntity | ChatGPTContentEntity | ClaudeContentEntity
            >
        ).html
    }

    return pageEntity as T
}

export function normalizeWebContentEntities<T extends ContentEntity>(
    entities: T[],
    options: NormalizeWebContentEntityOptions = {},
): T[] {
    return entities.map((entity) => normalizeWebContentEntity(entity, options))
}
