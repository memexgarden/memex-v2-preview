import { extractTextFromHtml } from '@app/common/utils/html-utils'
import {
    ContentEntity,
    PageEntity,
    RedditContentEntity,
    SubredditContentEntity,
} from '@app/common/features/page-interactions/types'
import {
    getFaviconAssetPathForHost,
    getFaviconAssetPathForUrl,
} from '@app/common/features/favicons/asset-path'
import { getPublicAssetUrl } from '@/utils/image-url'
import { getFaviconByUrl as getSharedFaviconByUrl } from '@/utils/favicon'
import {
    isSearchStopword,
    preprocessSearchQuery,
    tokenizeQuery,
} from '@app/common/features/search/utils'
import type { SearchChunkMatchContext } from '@app/common/features/cloud-functions/services/types'
import type { ImageUrlRuntimeConfig } from '@app/common/services/runtime-config'

export { extractTextFromHtml }

export const FAVICON_IMAGE_CACHE_TTL_MS = 1000 * 60 * 60 * 24 * 183
const YOUTUBE_LOGO_URL = '/public/files/icons/youtube-logo.svg'

function getRedditSubredditAvatarUrl(
    entity: Pick<RedditContentEntity, 'subreddit_id'>,
    runtimeConfig: ImageUrlRuntimeConfig,
): string | undefined {
    const subredditId = entity.subreddit_id?.trim()
    return subredditId
        ? getPublicAssetUrl(
              { path: `images/avatars/reddit/${subredditId}` },
              runtimeConfig,
          )
        : undefined
}

const STOP_WORDS = new Set([
    'a',
    'an',
    'and',
    'are',
    'as',
    'at',
    'be',
    'by',
    'for',
    'from',
    'how',
    'i',
    'if',
    'in',
    'is',
    'it',
    'of',
    'on',
    'or',
    'that',
    'the',
    'this',
    'to',
    'was',
    'we',
    'what',
    'when',
    'where',
    'who',
    'will',
    'with',
    'you',
])

export function getMeaningfulSearchTerms(query: string): string[] {
    const preprocessedQuery = preprocessSearchQuery(query)
    return tokenizeQuery(preprocessedQuery)
        .map((token) => token.term.toLowerCase())
        .filter(
            (term) =>
                term.length > 2 &&
                !STOP_WORDS.has(term) &&
                !isSearchStopword(term),
        )
}

export function extractSnippetsFromText(
    text: string,
    query: string,
    maxChars: number = 200,
): string[] {
    if (!text || !query) return []

    const terms = getMeaningfulSearchTerms(query)
    if (terms.length === 0) return []

    const snippets: string[] = []
    const escapedTerms = terms.map((term) =>
        term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
    )
    const lowerText = text.toLowerCase()

    const termRegex = new RegExp(`(${escapedTerms.join('|')})`, 'gi')
    let match: RegExpExecArray | null

    while ((match = termRegex.exec(text)) !== null) {
        const index = match.index
        const term = match[0]

        // Find sentence boundaries or max chars
        let start = Math.max(0, index - maxChars)
        let end = Math.min(text.length, index + term.length + maxChars)

        const beforeMatch = text.slice(start, index)
        const afterMatch = text.slice(index + term.length, end)

        const lastNewlineBefore = beforeMatch.lastIndexOf('\n')
        const sentenceEndsBefore = Array.from(beforeMatch.matchAll(/[.!?]\s+/g))
        const lastSentenceEndBefore =
            sentenceEndsBefore.length > 0
                ? sentenceEndsBefore[sentenceEndsBefore.length - 1].index! +
                  sentenceEndsBefore[sentenceEndsBefore.length - 1][0].length
                : -1

        const actualStart = Math.max(
            lastNewlineBefore + 1,
            lastSentenceEndBefore,
            0,
        )
        start = start + actualStart

        const firstNewlineAfter = afterMatch.indexOf('\n')
        const firstSentenceEndAfter = afterMatch.search(/[.!?]\s+/)

        let actualEnd = afterMatch.length
        if (firstNewlineAfter !== -1 && firstSentenceEndAfter !== -1) {
            actualEnd = Math.min(firstNewlineAfter, firstSentenceEndAfter + 1)
        } else if (firstNewlineAfter !== -1) {
            actualEnd = firstNewlineAfter
        } else if (firstSentenceEndAfter !== -1) {
            actualEnd = firstSentenceEndAfter + 1
        }
        end = index + term.length + actualEnd

        const snippet = text.slice(start, end).trim()
        if (snippet && !snippets.includes(snippet)) {
            snippets.push(snippet)
        }

        if (snippets.length >= 3) break
    }

    return snippets
}

type ChunkMatchSnippet = string | { text: string; offset: number }

const TIMESTAMPED_MATCH_CHUNK_TYPES = new Set([
    'transcript_chunk',
    'media_range',
])

function shouldHideChunkFromMatchPreview(chunk: {
    type: string
    metadata?: unknown
}): boolean {
    if (chunk.type === 'image_description') {
        return true
    }

    if (chunk.metadata == null || typeof chunk.metadata !== 'object') {
        return false
    }

    const metadata = chunk.metadata as { selector_type?: unknown }
    return metadata.selector_type === 'image'
}

function extractChunkStartOffset(metadata: unknown): number | null {
    if (metadata == null || typeof metadata !== 'object') {
        return null
    }

    const metadataRecord = metadata as {
        start_time?: unknown
        start_timestamp?: unknown
        offset?: unknown
        start?: unknown
    }

    for (const rawValue of [
        metadataRecord.start_time,
        metadataRecord.start_timestamp,
        metadataRecord.offset,
        metadataRecord.start,
    ]) {
        if (typeof rawValue === 'number' && Number.isFinite(rawValue)) {
            return rawValue
        }

        if (typeof rawValue === 'string' && rawValue.trim().length > 0) {
            const parsedValue = Number(rawValue)
            if (Number.isFinite(parsedValue)) {
                return parsedValue
            }
        }
    }

    return null
}

function orderChunkSnippetsForDisplay(
    context: SearchChunkMatchContext,
): ChunkMatchSnippet[] {
    const matchedChunk = context.chunks.find(
        (chunk) => chunk.id === context.matchedSourceContentId,
    )
    const neighborChunks = context.chunks.filter(
        (chunk) => chunk.id !== context.matchedSourceContentId,
    )

    return [...(matchedChunk ? [matchedChunk] : []), ...neighborChunks]
        .map((chunk) => {
            if (shouldHideChunkFromMatchPreview(chunk)) {
                return null
            }

            if (
                typeof chunk.text !== 'string' ||
                chunk.text.trim().length === 0
            ) {
                return null
            }

            const startOffset = extractChunkStartOffset(chunk.metadata)
            if (
                startOffset != null &&
                TIMESTAMPED_MATCH_CHUNK_TYPES.has(chunk.type)
            ) {
                return {
                    text: chunk.text,
                    offset: startOffset,
                }
            }

            return chunk.text
        })
        .filter((snippet): snippet is ChunkMatchSnippet => snippet != null)
}

export function extractSnippetsFromChunkMatches(
    chunkMatches: SearchChunkMatchContext[] | undefined,
    limit: number = 3,
): ChunkMatchSnippet[] {
    if (!chunkMatches?.length) {
        return []
    }

    const snippets: ChunkMatchSnippet[] = []
    const seenSnippets = new Set<string>()
    for (const context of chunkMatches) {
        for (const snippet of orderChunkSnippetsForDisplay(context)) {
            const snippetKey =
                typeof snippet === 'string'
                    ? `text:${snippet}`
                    : `offset:${snippet.offset}:${snippet.text}`

            if (!seenSnippets.has(snippetKey)) {
                seenSnippets.add(snippetKey)
                snippets.push(snippet)
            }

            if (snippets.length >= limit) {
                return snippets
            }
        }
    }

    return snippets
}

export const getFaviconUrl = (
    entity: ContentEntity,
    runtimeConfig: ImageUrlRuntimeConfig,
) => {
    if (entity.type === 'twitter' || entity.type === 'twitterProfile') {
        return getCachedFaviconUrlForHost('x.com', runtimeConfig)
    }
    if (entity.type === 'instagram' || entity.type === 'instagramProfile') {
        return getCachedFaviconUrlForHost('instagram.com', runtimeConfig)
    }
    if (
        entity.type === 'youtube' ||
        entity.type === 'youtubeShorts' ||
        entity.type === 'youtubeChannel'
    ) {
        return YOUTUBE_LOGO_URL
    }
    if (entity.type === 'reddit') {
        const redditEntity = entity as RedditContentEntity
        return (
            getRedditSubredditAvatarUrl(redditEntity, runtimeConfig) ||
            redditEntity.subreddit_favicon_url ||
            redditEntity.author_favicon_url ||
            getCachedFaviconUrlForHost('reddit.com', runtimeConfig)
        )
    }
    if (entity.type === 'subreddit') {
        const subredditEntity = entity as SubredditContentEntity
        return (
            subredditEntity.media?.find((entry) => entry.type === 'avatar')
                ?.original_url ??
            getCachedFaviconUrlForHost('reddit.com', runtimeConfig)
        )
    }

    const pageEntity = entity as PageEntity
    try {
        const url = pageEntity.url
        if (!url) return undefined
        return getFaviconByUrl(url, runtimeConfig)
    } catch (e) {
        return undefined
    }
}

function getCachedFaviconUrlForHost(
    host: string,
    runtimeConfig: ImageUrlRuntimeConfig,
): string | undefined {
    const assetPath = getFaviconAssetPathForHost(host)
    return assetPath
        ? getPublicAssetUrl({ path: assetPath }, runtimeConfig)
        : undefined
}

export function getFaviconCandidateSources(
    entity: ContentEntity,
    runtimeConfig: ImageUrlRuntimeConfig,
): {
    src?: string
    fallbackSrcs: string[]
    retryUnavailableFallbackSrcs: string[]
} {
    if (entity.type !== 'web') {
        const faviconUrl = getFaviconUrl(entity, runtimeConfig)
        return {
            src: faviconUrl,
            fallbackSrcs: [],
            retryUnavailableFallbackSrcs: [],
        }
    }

    const pageEntity = entity as PageEntity
    const assetPath = getFaviconAssetPathForUrl(pageEntity.url)
    const cloudFaviconUrl = assetPath
        ? getPublicAssetUrl({ path: assetPath }, runtimeConfig)
        : undefined
    const originalFaviconUrl = pageEntity.favicon_url?.trim() || undefined

    return {
        src: cloudFaviconUrl ?? originalFaviconUrl,
        fallbackSrcs: [
            ...(cloudFaviconUrl && originalFaviconUrl
                ? [originalFaviconUrl]
                : []),
            ...(cloudFaviconUrl ? [cloudFaviconUrl] : []),
        ],
        retryUnavailableFallbackSrcs: cloudFaviconUrl ? [cloudFaviconUrl] : [],
    }
}
export const getFaviconByUrl = (
    url: string,
    runtimeConfig: ImageUrlRuntimeConfig,
) => getSharedFaviconByUrl(url, runtimeConfig)
