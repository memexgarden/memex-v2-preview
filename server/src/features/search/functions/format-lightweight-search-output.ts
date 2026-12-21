import type {
    SearchContentLightweightContext,
    SearchContentLightweightOutput,
    SearchContentMeta,
} from '@app/common/features/cloud-functions/services/types'
import type {
    ContentEntity,
    MediaEntry,
} from '@app/common/features/page-interactions/types'
import { getContentEntityUrl } from '~/utils/page-interactions'
import type { ImageUrlRuntimeConfig } from '@app/common/services/runtime-config'
import { extractChatThreadEmbeddingTexts } from '../extractors/shared/chat'
import { stripTranscriptSummaryReferences } from '../utils/transcript-summary-references'

const TEXT_LIMIT = 500
const MEDIA_DESCRIPTION_LIMIT = 2

type ContentRecord = Record<string, unknown>

function text(value: unknown, limit = TEXT_LIMIT): string | undefined {
    if (typeof value !== 'string') return undefined
    const normalized = value.replace(/\s+/g, ' ').trim()
    if (!normalized) return undefined
    return normalized.slice(0, limit)
}

function strings(value: unknown): string[] | undefined {
    if (!Array.isArray(value)) return undefined
    const result = value.flatMap((entry) => text(entry, 160) ?? [])
    return result.length > 0 ? result : undefined
}

function record(entity: ContentEntity): ContentRecord {
    return entity as unknown as ContentRecord
}

function mediaDescriptions(entity: ContentEntity): string[] | undefined {
    const media = record(entity).media
    if (!Array.isArray(media)) return undefined

    const descriptions = media.flatMap((entry) => {
        if (!entry || typeof entry !== 'object') return []
        const description = text(
            (entry as MediaEntry & { description?: unknown }).description,
            240,
        )
        return description ? [description] : []
    })
    return descriptions.length > 0
        ? descriptions.slice(0, MEDIA_DESCRIPTION_LIMIT)
        : undefined
}

function mediaSummary(entity: ContentEntity): string | undefined {
    const media = record(entity).media
    if (!Array.isArray(media)) return undefined

    for (const entry of media) {
        if (!entry || typeof entry !== 'object') continue
        const summary = (entry as { summary?: unknown }).summary
        if (!summary || typeof summary !== 'object' || Array.isArray(summary)) {
            continue
        }
        const localizedSummary = summary as Record<string, unknown>
        const value = text(
            localizedSummary.en ?? Object.values(localizedSummary)[0],
        )
        if (value) return value
    }

    return undefined
}

function searchSummary(entity: ContentEntity): string | undefined {
    const source = record(entity)
    const summary = text(source.summary) ?? mediaSummary(entity)
    if (!summary) return undefined

    return text(stripTranscriptSummaryReferences(summary))
}

function set(
    context: SearchContentLightweightContext,
    key: keyof SearchContentLightweightContext,
    value: string | string[] | undefined,
): void {
    if (value === undefined) return
    context[key] = value as never
}

function buildContext(entity: ContentEntity): SearchContentLightweightContext {
    const source = record(entity)
    const context: SearchContentLightweightContext = {}
    const title = text(source.title)
    const description = text(source.description)
    const summary = searchSummary(entity)
    const excerpt = text(source.full_text ?? source.text)

    switch (entity.type) {
        case 'web':
        case 'substack':
        case 'chatgpt':
        case 'claude':
            set(context, 'title', title)
            set(context, 'author', text(source.author))
            set(context, 'description', description)
            set(context, 'summary', summary)
            set(context, 'excerpt', excerpt)
            break
        case 'pdf':
            set(context, 'title', title)
            set(context, 'authors', strings(source.authors))
            set(context, 'description', text(source.abstract))
            break
        case 'youtube':
        case 'youtubeShorts':
            set(context, 'title', title)
            set(context, 'channel', text(source.channel_title))
            set(context, 'description', description)
            set(context, 'summary', summary)
            set(context, 'mediaDescriptions', mediaDescriptions(entity))
            break
        case 'rumble':
            set(context, 'title', title)
            set(context, 'channel', text(source.author_name))
            set(context, 'description', description)
            break
        case 'rumbleChannel':
            set(context, 'title', title)
            set(context, 'authorHandle', text(source.channel_path))
            break
        case 'twitter':
            set(context, 'author', text(source.author_name))
            set(context, 'authorHandle', text(source.author_handle))
            set(context, 'excerpt', text(source.text))
            set(context, 'quote', text(source.quote_tweet))
            set(context, 'mediaDescriptions', mediaDescriptions(entity))
            break
        case 'twitterProfile':
            set(context, 'title', text(source.author_name))
            set(context, 'authorHandle', text(source.author_handle))
            set(context, 'description', description)
            break
        case 'instagram':
            set(context, 'author', text(source.author_name))
            set(context, 'authorHandle', text(source.author_handle))
            set(context, 'excerpt', text(source.caption))
            set(context, 'mediaDescriptions', mediaDescriptions(entity))
            break
        case 'instagramProfile':
            set(context, 'title', text(source.author_name))
            set(context, 'authorHandle', text(source.author_handle))
            set(context, 'description', description)
            break
        case 'tiktok': {
            const author =
                source.author && typeof source.author === 'object'
                    ? (source.author as ContentRecord)
                    : {}
            set(context, 'author', text(author.nickname))
            set(context, 'authorHandle', text(author.uniqueId))
            set(context, 'description', description)
            set(context, 'mediaDescriptions', mediaDescriptions(entity))
            break
        }
        case 'facebook':
            set(context, 'author', text(source.author_name))
            set(context, 'authorHandle', text(source.author_handle))
            set(context, 'excerpt', text(source.text))
            set(context, 'mediaDescriptions', mediaDescriptions(entity))
            break
        case 'linkedin':
            set(context, 'author', text(source.author_name))
            set(context, 'authorHandle', text(source.author_handle))
            set(context, 'headline', text(source.headline))
            set(context, 'title', title)
            set(context, 'description', text(source.og_description))
            set(context, 'excerpt', text(source.text))
            break
        case 'linkedinProfile':
            set(context, 'title', text(source.author_name) ?? title)
            set(context, 'authorHandle', text(source.author_handle))
            set(context, 'headline', text(source.headline))
            set(context, 'description', description)
            break
        case 'linkedinCompany':
            set(context, 'title', text(source.name) ?? title)
            set(context, 'headline', text(source.slogan ?? source.tagline))
            set(
                context,
                'description',
                text(
                    source.about ??
                        source.about_us ??
                        source.aboutUs ??
                        source.description,
                ),
            )
            set(context, 'subtitle', text(source.industry))
            break
        case 'reddit':
            set(context, 'title', title)
            set(context, 'author', text(source.author_name))
            set(context, 'authorHandle', text(source.author_handle))
            set(context, 'subreddit', text(source.subreddit_name))
            set(context, 'excerpt', text(source.text))
            set(context, 'mediaDescriptions', mediaDescriptions(entity))
            break
        case 'subreddit':
            set(context, 'title', title ?? text(source.subreddit_name))
            set(context, 'description', description)
            break
        case 'substackPublication':
            set(context, 'title', title)
            set(context, 'author', text(source.author_name))
            set(context, 'description', description)
            set(context, 'sourcePlatform', text(source.source_platform))
            break
        case 'youtubeChannel':
            set(context, 'title', title)
            set(context, 'authorHandle', text(source.channel_handle))
            set(context, 'description', description)
            set(context, 'mediaDescriptions', mediaDescriptions(entity))
            break
        case 'book':
            set(context, 'title', title)
            set(context, 'subtitle', text(source.subtitle))
            set(context, 'authors', strings(source.authors))
            set(context, 'publisher', text(source.publisher))
            set(context, 'description', description)
            set(context, 'categories', strings(source.categories))
            break
        case 'audiobook':
            set(context, 'title', title)
            set(context, 'subtitle', text(source.subtitle))
            set(context, 'authors', strings(source.authors))
            set(context, 'narrators', strings(source.narrators))
            set(context, 'publisher', text(source.publisher))
            set(context, 'description', description)
            set(context, 'categories', strings(source.categories))
            break
        case 'image':
            set(context, 'description', description)
            set(context, 'title', text(source.source_title))
            break
        case 'annotation':
            set(context, 'excerpt', text(source.text))
            break
        case 'chatThread':
            set(context, 'title', title)
            set(context, 'summary', text(source.summary))
            // Durable chat threads keep messages in chat_thread_messages rather
            // than embedding them in content_entities.metadata.
            set(
                context,
                'excerpt',
                text(
                    extractChatThreadEmbeddingTexts(
                        Array.isArray(entity.messages) ? entity.messages : [],
                    ).at(-1),
                ),
            )
            break
        case 'transcribedMedia':
            set(context, 'title', title)
            set(context, 'summary', summary)
            break
        default:
            set(context, 'title', title)
            set(context, 'author', text(source.author ?? source.author_name))
            set(context, 'description', description)
            set(context, 'summary', summary)
            set(context, 'excerpt', excerpt)
            set(context, 'mediaDescriptions', mediaDescriptions(entity))
    }

    set(context, 'summary', summary)

    return context
}

export function buildLightweightSearchOutput(params: {
    results: ContentEntity[]
    meta: SearchContentMeta
    runtimeConfig: ImageUrlRuntimeConfig
}): SearchContentLightweightOutput {
    return {
        results: params.results.map((entity) => ({
            contentEntityId: entity.id,
            type: entity.type,
            url: getContentEntityUrl(entity, params.runtimeConfig) ?? null,
            context: buildContext(entity),
            ...('references' in entity &&
            entity.type !== 'annotation' &&
            Array.isArray(entity.references) &&
            entity.references.length
                ? { backlinks: entity.references.map((post) => post.id) }
                : {}),
        })),
        meta: params.meta,
    }
}
