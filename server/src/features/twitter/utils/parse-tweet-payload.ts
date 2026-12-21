import type {
    TweetContentEntity,
    TweetLink,
} from '@app/common/features/page-interactions/types'
import { generateUUID } from '@app/common/utils/generate-uuid'
import { decodeHTML } from '@app/common/utils/html-utils'
import { extractYoutubeIdFromUrl } from '@app/common/utils/url-utils/youtube-url'
import { normalizeTwitterMediaEntries } from '@app/common/features/twitter/utils/media'

type RawRecord = Record<string, unknown>
type TweetVideoSource = {
    thumbnail_url?: string
    original_url?: string
    transcript_source_url?: string
}
const MAX_TWITTER_TRANSCRIPT_SOURCE_BITRATE = 900_000

function asRecord(value: unknown): RawRecord | null {
    return value != null && typeof value === 'object' && !Array.isArray(value)
        ? (value as RawRecord)
        : null
}

function asNonEmptyString(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim().length > 0
        ? value.trim()
        : undefined
}

function getSortedTwitterMp4Variants(
    variants: RawRecord[] | undefined,
): Array<{ url: string; bitrate?: number }> {
    return (variants ?? [])
        .map((variant) => {
            if (
                typeof variant.url !== 'string' ||
                typeof variant.content_type !== 'string' ||
                variant.content_type !== 'video/mp4'
            ) {
                return null
            }

            return {
                url: variant.url,
                ...(typeof variant.bitrate === 'number'
                    ? { bitrate: variant.bitrate }
                    : {}),
            }
        })
        .filter(
            (variant): variant is { url: string; bitrate?: number } =>
                variant != null,
        )
        .sort((a, b) => {
            const aBitrate =
                typeof a.bitrate === 'number'
                    ? a.bitrate
                    : Number.POSITIVE_INFINITY
            const bBitrate =
                typeof b.bitrate === 'number'
                    ? b.bitrate
                    : Number.POSITIVE_INFINITY

            return aBitrate - bBitrate
        })
}

function getTwitterHlsVariantUrl(
    variants: RawRecord[] | undefined,
): string | undefined {
    return (variants ?? []).find(
        (variant) =>
            typeof variant.url === 'string' &&
            typeof variant.content_type === 'string' &&
            variant.content_type === 'application/x-mpegURL',
    )?.url as string | undefined
}

function getPreferredTwitterTranscriptSourceUrl(params: {
    hlsVariantUrl?: string
    mp4Variants: Array<{ url: string; bitrate?: number }>
}): string | undefined {
    if (params.hlsVariantUrl) {
        return params.hlsVariantUrl
    }

    const { mp4Variants } = params
    return (
        mp4Variants
            .toReversed()
            .find(
                (variant) =>
                    typeof variant.bitrate === 'number' &&
                    variant.bitrate <= MAX_TWITTER_TRANSCRIPT_SOURCE_BITRATE,
            )?.url ?? mp4Variants[0]?.url
    )
}

function getPreferredTwitterOriginalVideoUrl(
    mp4Variants: Array<{ url: string; bitrate?: number }>,
): string | undefined {
    const lowestBitrateVariant = mp4Variants.find(
        (variant) => typeof variant.bitrate === 'number',
    )

    return lowestBitrateVariant?.url ?? mp4Variants[0]?.url
}

function getNestedValue(source: unknown, keys: string[]): unknown | undefined {
    let current: unknown = source
    for (const key of keys) {
        if (typeof current !== 'object' || current === null) {
            return undefined
        }
        current = (current as RawRecord)[key]
    }
    return current
}

function unwrapTweetNode(candidate: unknown): RawRecord | null {
    const visited = new Set<RawRecord>()
    let current = asRecord(candidate)

    while (current && !visited.has(current)) {
        visited.add(current)

        if (asRecord(current.legacy)) {
            return current
        }

        const wrappedTweet = asRecord(current.tweet)
        if (wrappedTweet) {
            current = wrappedTweet
            continue
        }

        const nestedTweetResult = asRecord(
            getNestedValue(current, ['tweet_results', 'result']),
        )
        if (nestedTweetResult) {
            current = nestedTweetResult
            continue
        }

        const nestedResult = asRecord(current.result)
        if (nestedResult) {
            current = nestedResult
            continue
        }

        break
    }

    return null
}

function getTweetNode(payload: unknown): RawRecord {
    const tweetNodePaths = [
        ['result', 'tweetResult', 'result'],
        ['result', 'data', 'tweetResult', 'result'],
        ['data', 'tweetResult', 'result'],
        ['tweetResult', 'result'],
    ]

    for (const path of tweetNodePaths) {
        const tweetNode = unwrapTweetNode(getNestedValue(payload, path))
        if (tweetNode) {
            return tweetNode
        }
    }

    throw new Error('Tweet not found')
}

function getTweetMediaEntries(params: {
    legacyTweet: RawRecord
    articleData?: { images: string[] }
}): RawRecord[] {
    return [
        ...((getNestedValue(params.legacyTweet, [
            'extended_entities',
            'media',
        ]) as RawRecord[]) ?? []),
        ...((getNestedValue(params.legacyTweet, [
            'entities',
            'media',
        ]) as RawRecord[]) ?? []),
        ...(params.articleData?.images?.map((url) => ({
            type: 'photo',
            media_url_https: url,
        })) ?? []),
    ]
}

function getTweetUrlEntries(params: {
    legacyTweet: RawRecord
    tweetNode: RawRecord
}): RawRecord[] {
    const urlPaths = [
        ['entities', 'urls'],
        ['note_tweet', 'note_tweet_results', 'result', 'entity_set', 'urls'],
        ['note_tweet', 'note_tweet_results', 'result', 'entities', 'urls'],
    ] as const

    const combined: RawRecord[] = []
    const seen = new Set<string>()

    for (const path of urlPaths) {
        const source =
            path[0] === 'entities' ? params.legacyTweet : params.tweetNode
        const entries = getNestedValue(source, path as unknown as string[])
        if (!Array.isArray(entries)) {
            continue
        }

        for (const entry of entries) {
            const record = asRecord(entry)
            if (!record) {
                continue
            }

            const key =
                asNonEmptyString(record.expanded_url) ??
                asNonEmptyString(record.url) ??
                asNonEmptyString(record.display_url)
            if (!key || seen.has(key)) {
                continue
            }

            seen.add(key)
            combined.push(record)
        }
    }

    return combined
}

function extractYoutubeVideoEntriesFromUrls(
    urlEntries: RawRecord[],
): Array<{ videoId: string; canonicalUrl: string }> {
    const seenVideoIds = new Set<string>()
    const youtubeVideos: Array<{ videoId: string; canonicalUrl: string }> = []

    for (const entry of urlEntries) {
        const expandedUrl = asNonEmptyString(entry.expanded_url)
        const shortUrl = asNonEmptyString(entry.url)
        const displayUrl = asNonEmptyString(entry.display_url)

        const candidates = [expandedUrl, shortUrl, displayUrl].filter(
            (value): value is string => !!value,
        )

        for (const candidate of candidates) {
            const normalizedCandidate = candidate.startsWith('http')
                ? candidate
                : `https://${candidate}`
            const videoId = extractYoutubeIdFromUrl(normalizedCandidate)
            if (!videoId || seenVideoIds.has(videoId)) {
                continue
            }

            seenVideoIds.add(videoId)
            youtubeVideos.push({
                videoId,
                canonicalUrl: `https://www.youtube.com/watch?v=${videoId}`,
            })
            break
        }
    }

    return youtubeVideos
}

function toTweetLinks(urlEntries: RawRecord[]): TweetLink[] {
    return urlEntries.flatMap((entry): TweetLink[] => {
        const expandedUrl = asNonEmptyString(entry.expanded_url)
        const shortUrl = asNonEmptyString(entry.url)
        if (!expandedUrl || !shortUrl) {
            return []
        }

        const displayUrl = asNonEmptyString(entry.display_url)
        const mediaKey = asNonEmptyString(entry.media_key)
        const kind = entry.kind
        const mediaType = entry.media_type
        return [
            {
                short_url: shortUrl,
                expanded_url: expandedUrl,
                ...(displayUrl ? { display_url: displayUrl } : {}),
                ...(kind === 'media' || kind === 'quote' || kind === 'link'
                    ? { kind }
                    : {}),
                ...(mediaKey ? { media_key: mediaKey } : {}),
                ...(mediaType === 'photo' ||
                mediaType === 'video' ||
                mediaType === 'animated_gif'
                    ? { media_type: mediaType }
                    : {}),
                ...(typeof entry.start === 'number'
                    ? { start: entry.start }
                    : {}),
                ...(typeof entry.end === 'number' ? { end: entry.end } : {}),
            },
        ]
    })
}

function extractTweetVideoUrls(mediaEntry: RawRecord): TweetVideoSource {
    const thumbnailUrl = mediaEntry.media_url_https as string | undefined
    const videoInfo = mediaEntry.video_info as RawRecord | undefined
    const variants = videoInfo?.variants as RawRecord[] | undefined
    const hlsVariantUrl = getTwitterHlsVariantUrl(variants)
    const mp4Variants = getSortedTwitterMp4Variants(variants)
    const originalUrl = getPreferredTwitterOriginalVideoUrl(mp4Variants)
    const transcriptSourceUrl = getPreferredTwitterTranscriptSourceUrl({
        hlsVariantUrl,
        mp4Variants,
    })

    return {
        ...(thumbnailUrl ? { thumbnail_url: thumbnailUrl } : {}),
        ...(originalUrl ? { original_url: originalUrl } : {}),
        ...(transcriptSourceUrl
            ? { transcript_source_url: transcriptSourceUrl }
            : {}),
    }
}

function createUtf16RangeConverter(value: string) {
    const utf16Offsets = [0]
    for (const codePoint of value) {
        utf16Offsets.push(
            utf16Offsets[utf16Offsets.length - 1] + codePoint.length,
        )
    }

    return (offset: number, length: number) => {
        const utf16Offset = utf16Offsets[offset] ?? value.length
        const utf16End = utf16Offsets[offset + length] ?? value.length

        return {
            offset: utf16Offset,
            length: utf16End - utf16Offset,
        }
    }
}

function articleToMarkdown(articleNode: RawRecord): {
    markdown: string
    title: string
    images: string[]
} {
    const title = (articleNode.title as string) || ''
    const coverMediaUrl = getNestedValue(articleNode, [
        'cover_media',
        'media_info',
        'original_img_url',
    ]) as string | undefined

    const contentState = getNestedValue(articleNode, ['content_state']) as
        | RawRecord
        | undefined
    if (!contentState) {
        const previewText = articleNode.preview_text as string | undefined
        let markdown = title ? `# ${title}` : ''
        if (previewText) {
            markdown += markdown ? `\n\n${previewText}` : previewText
        }
        return {
            markdown: markdown.trim(),
            title,
            images: coverMediaUrl ? [coverMediaUrl] : [],
        }
    }

    const blocks = (contentState.blocks as RawRecord[]) ?? []
    const entityMap =
        (contentState.entityMap as Record<string, RawRecord>) ?? {}
    const articleImages: string[] = []

    if (coverMediaUrl) {
        articleImages.push(coverMediaUrl)
    }

    let markdown = ''

    if (title) {
        markdown += `# ${title}\n\n`
    }

    if (coverMediaUrl) {
        markdown += `![Cover Image](${coverMediaUrl})\n\n`
    }

    for (const block of blocks) {
        const type = block.type as string
        let text = (block.text as string) ?? ''
        const toUtf16Range = createUtf16RangeConverter(text)

        const styles = (block.inlineStyleRanges as RawRecord[]) ?? []
        const entities = (block.entityRanges as RawRecord[]) ?? []

        const changes: {
            offset: number
            length: number
            prefix: string
            suffix: string
        }[] = []

        for (const style of styles) {
            const styleName = style.style as string
            let prefix = ''
            let suffix = ''
            if (styleName === 'Bold') {
                prefix = '**'
                suffix = '**'
            } else if (styleName === 'Italic') {
                prefix = '_'
                suffix = '_'
            }
            if (prefix) {
                changes.push({
                    ...toUtf16Range(
                        style.offset as number,
                        style.length as number,
                    ),
                    prefix,
                    suffix,
                })
            }
        }

        for (const entityRange of entities) {
            const entity = entityMap[entityRange.key as string]
            if (!entity) {
                continue
            }

            const entityType = entity.type as string
            const entityData = entity.data as RawRecord | undefined
            if (!entityData) {
                continue
            }

            let prefix = ''
            let suffix = ''

            if (entityType === 'LINK') {
                prefix = '['
                suffix = `](${entityData.url})`
            } else if (entityType === 'IMAGE') {
                const imageUrl = (entityData.url || entityData.src) as string
                if (imageUrl) {
                    prefix = '!['
                    suffix = `](${imageUrl})`
                    articleImages.push(imageUrl)
                }
            }

            if (prefix) {
                changes.push({
                    ...toUtf16Range(
                        entityRange.offset as number,
                        entityRange.length as number,
                    ),
                    prefix,
                    suffix,
                })
            }
        }

        changes.sort((a, b) => b.offset - a.offset || b.length - a.length)

        for (const change of changes) {
            const start = change.offset
            const end = change.offset + change.length
            text =
                text.slice(0, start) +
                change.prefix +
                text.slice(start, end) +
                change.suffix +
                text.slice(end)
        }

        if (type === 'header-one') {
            markdown += `# ${text}\n\n`
        } else if (type === 'header-two') {
            markdown += `## ${text}\n\n`
        } else if (type === 'header-three') {
            markdown += `### ${text}\n\n`
        } else if (type === 'unordered-list-item') {
            markdown += `- ${text}\n`
        } else if (type === 'ordered-list-item') {
            markdown += `1. ${text}\n`
        } else if (type === 'blockquote') {
            markdown += `> ${text}\n\n`
        } else {
            markdown += `${text}\n\n`
        }
    }

    return {
        markdown: markdown.trim(),
        title,
        images: articleImages,
    }
}

export type ParsedTweetData = Omit<
    TweetContentEntity,
    'id' | 'userId' | 'created_at' | 'updated_at' | 'tag_ids'
>

function extractQuotedTweetExternalIdFromTweetNode(
    tweetNode: RawRecord,
): string | undefined {
    const legacyTweet = asRecord(getNestedValue(tweetNode, ['legacy']))
    const legacyQuotedStatusId =
        asNonEmptyString(legacyTweet?.quoted_status_id_str) ??
        (typeof legacyTweet?.quoted_status_id === 'number'
            ? String(legacyTweet.quoted_status_id)
            : undefined)

    if (legacyQuotedStatusId) {
        return legacyQuotedStatusId
    }

    return asNonEmptyString(
        unwrapTweetNode(getNestedValue(tweetNode, ['quoted_status_result']))?.[
            'rest_id'
        ],
    )
}

export function extractQuotedTweetExternalId(
    payload: unknown,
): string | undefined {
    return extractQuotedTweetExternalIdFromTweetNode(getTweetNode(payload))
}

export function extractTweetVideoTranscriptSourceMap(
    payload: unknown,
): Record<string, string> {
    const tweetNode = getTweetNode(payload)
    const legacyTweet = getNestedValue(tweetNode, ['legacy']) as RawRecord

    if (!legacyTweet) {
        throw new Error('Tweet not found')
    }

    const articleNode = (getNestedValue(tweetNode, [
        'article',
        'article_results',
        'result',
    ]) ?? getNestedValue(tweetNode, ['article', 'article_result'])) as
        | RawRecord
        | undefined
    const articleData = articleNode ? articleToMarkdown(articleNode) : undefined
    const media = getTweetMediaEntries({ legacyTweet, articleData })
    const seenUrls = new Set<string>()
    const transcriptSourceMap: Record<string, string> = {}

    for (const mediaEntry of media) {
        if (mediaEntry.type !== 'video') {
            continue
        }

        const thumbnailUrl = mediaEntry.media_url_https as string | undefined
        if (!thumbnailUrl || seenUrls.has(thumbnailUrl)) {
            continue
        }
        seenUrls.add(thumbnailUrl)

        const videoUrls = extractTweetVideoUrls(mediaEntry)
        const key = videoUrls.thumbnail_url ?? videoUrls.original_url
        if (key && videoUrls.transcript_source_url) {
            transcriptSourceMap[key] = videoUrls.transcript_source_url
        }
    }

    return transcriptSourceMap
}

export function parseTweetPayload(
    payload: unknown,
    tweetId: string,
): ParsedTweetData {
    const tweetNode = getTweetNode(payload)

    const legacyTweet = getNestedValue(tweetNode, ['legacy']) as RawRecord

    if (!legacyTweet) {
        throw new Error('Tweet not found')
    }

    const authorLegacy = getNestedValue(tweetNode, [
        'core',
        'user_results',
        'result',
    ]) as RawRecord | undefined

    if (!authorLegacy) {
        throw new Error('Author not found')
    }

    const author_name = getNestedValue(authorLegacy, ['core', 'name']) as string

    if (!author_name) {
        throw new Error('Author name not found')
    }

    const author_handle = getNestedValue(authorLegacy, [
        'core',
        'screen_name',
    ]) as string

    if (!author_handle) {
        throw new Error('Author handle not found')
    }

    const author_id = asNonEmptyString(authorLegacy.rest_id)
    const author_profile_image_url =
        asNonEmptyString(
            getNestedValue(authorLegacy, ['legacy', 'profile_image_url_https']),
        ) ??
        asNonEmptyString(getNestedValue(authorLegacy, ['avatar', 'image_url']))
    const authorVerifiedValue =
        getNestedValue(authorLegacy, ['verification', 'verified']) ??
        authorLegacy.is_blue_verified ??
        getNestedValue(authorLegacy, ['legacy', 'verified'])
    const author_verified =
        typeof authorVerifiedValue === 'boolean'
            ? authorVerifiedValue
            : undefined
    const author_verified_type = asNonEmptyString(
        getNestedValue(authorLegacy, ['verification', 'verified_type']) ??
            getNestedValue(authorLegacy, ['legacy', 'verified_type']),
    )

    const articleNode = (getNestedValue(tweetNode, [
        'article',
        'article_results',
        'result',
    ]) ?? getNestedValue(tweetNode, ['article', 'article_result'])) as
        | RawRecord
        | undefined

    const articleData = articleNode ? articleToMarkdown(articleNode) : undefined

    const noteTweetText = getNestedValue(tweetNode, [
        'note_tweet',
        'note_tweet_results',
        'result',
        'text',
    ]) as string | undefined

    let text: string | undefined
    if (articleData) {
        text = articleData.markdown
    } else if (noteTweetText) {
        text = noteTweetText
    } else if (legacyTweet.full_text) {
        text = legacyTweet.full_text as string
    }

    if (!text) {
        throw new Error('Text not found')
    }

    const published_at =
        typeof legacyTweet?.created_at === 'string'
            ? Date.parse(legacyTweet.created_at)
            : undefined

    const media = getTweetMediaEntries({ legacyTweet, articleData })
    const tweetUrlEntries = getTweetUrlEntries({
        legacyTweet,
        tweetNode,
    })
    const youtubeVideoEntries =
        extractYoutubeVideoEntriesFromUrls(tweetUrlEntries)

    const parsedMedia: TweetContentEntity['media'] = []
    const seenUrls = new Set<string>()

    for (const mediaEntry of media as RawRecord[]) {
        const type = mediaEntry.type === 'video' ? 'video' : 'photo'
        const url = mediaEntry.media_url_https as string | undefined

        if (!url || seenUrls.has(url)) {
            continue
        }
        seenUrls.add(url)

        if (type === 'photo') {
            parsedMedia.push({
                type: 'image',
                asset_id: generateUUID(),
                original_url: url,
                description: '',
            })
        } else if (type === 'video') {
            const videoInfo = mediaEntry?.video_info as RawRecord | undefined
            const videoUrls = extractTweetVideoUrls(mediaEntry)

            const videoObj: {
                type: 'video'
                original_url?: string
                audio_url?: string
                thumbnail?: {
                    type: 'image'
                    asset_id: string
                    original_url: string
                    description: string
                }
                duration?: number
            } = {
                type: 'video',
            }
            if (videoUrls.original_url) {
                videoObj.original_url = videoUrls.original_url
            }
            if (videoUrls.transcript_source_url) {
                videoObj.audio_url = videoUrls.transcript_source_url
            }
            if (videoUrls.thumbnail_url) {
                videoObj.thumbnail = {
                    type: 'image',
                    asset_id: generateUUID(),
                    original_url: videoUrls.thumbnail_url,
                    description: '',
                }
            }
            if (typeof videoInfo?.duration_millis === 'number') {
                videoObj.duration = videoInfo.duration_millis / 1000
            }
            parsedMedia.push(videoObj)
        }
    }

    if (youtubeVideoEntries.length > 0) {
        const existingVideoOriginalUrls = new Set(
            parsedMedia
                .map((entry) => {
                    if (entry.type === 'video' || entry.type === 'youtube') {
                        return entry.original_url?.trim()
                    }
                    return undefined
                })
                .filter((url): url is string => !!url),
        )

        for (const youtubeVideo of youtubeVideoEntries) {
            if (existingVideoOriginalUrls.has(youtubeVideo.canonicalUrl)) {
                continue
            }

            parsedMedia.push({
                type: 'youtube',
                original_url: youtubeVideo.canonicalUrl,
            })
            existingVideoOriginalUrls.add(youtubeVideo.canonicalUrl)
        }
    }

    return {
        type: 'twitter',
        author_id,
        author_name: decodeHTML(author_name),
        author_handle: author_handle,
        author_profile_image_url,
        author_verified,
        author_verified_type,
        ...(articleData && { title: decodeHTML(articleData.title) }),
        text: decodeHTML(text),
        published_at: published_at,
        ...(tweetUrlEntries.length > 0
            ? { links: toTweetLinks(tweetUrlEntries) }
            : {}),
        media: normalizeTwitterMediaEntries({
            media: parsedMedia,
            text: [
                text,
                ...tweetUrlEntries.map((entry) => entry.expanded_url),
            ].join('\n'),
        }),
    }
}
