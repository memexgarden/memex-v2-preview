import type {
    ChatGPTContentEntity,
    ClaudeContentEntity,
    ContentEntity,
    PageEntity,
    SubstackPostEntity,
} from '@app/common/features/page-interactions/types'
import { normalizePublishedAt } from '@app/common/features/page-interactions/utils/normalize-published-at'

type NormalizeWebContentEntityOptions = {
    includeHtml?: boolean
    includeFullText?: boolean
}

const clampExcessiveLineBreaks = (text: string): string =>
    text.replace(/\n{4,}/g, '\n\n\n')

const stripHtmlToText = (html: string): string =>
    html
        .replace(/<[^>]*>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()

export async function normalizeWebContentEntityForResponse<
    T extends ContentEntity,
>(entity: T, options: NormalizeWebContentEntityOptions = {}): Promise<T> {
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
    delete (
        pageEntity as Partial<
            | PageEntity
            | SubstackPostEntity
            | ChatGPTContentEntity
            | ClaudeContentEntity
        >
    ).full_text

    if (options.includeFullText !== false && html) {
        try {
            const { parseHTML } = await import('linkedom')
            const { document } = parseHTML(html)
            const fullText = clampExcessiveLineBreaks(
                document.body?.innerText || document.body?.textContent || '',
            ).trim()
            if (fullText.length > 0) {
                pageEntity.full_text = fullText
            }
        } catch {
            const fullText = stripHtmlToText(html)
            if (fullText.length > 0) {
                pageEntity.full_text = fullText
            }
        }
    }

    if (!options.includeHtml) {
        delete (
            pageEntity as Partial<
                | PageEntity
                | SubstackPostEntity
                | ChatGPTContentEntity
                | ClaudeContentEntity
            >
        ).html
    }

    return pageEntity as T
}

export async function normalizeWebContentEntitiesForResponse<
    T extends ContentEntity,
>(entities: T[], options: NormalizeWebContentEntityOptions = {}): Promise<T[]> {
    return Promise.all(
        entities.map((entity) =>
            normalizeWebContentEntityForResponse(entity, options),
        ),
    )
}
