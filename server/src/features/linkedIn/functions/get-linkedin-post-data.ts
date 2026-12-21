import type {
    AvatarMediaEntry,
    LinkedInCompanyContentEntity,
    LinkedInContentEntity,
    LinkedInProfileContentEntity,
    SocialPostMediaEntry,
} from '@app/common/features/page-interactions/types'
import {
    getContentIdForUrl,
    getLinkedInProfileIdFromUrl,
} from '@app/common/features/page-interactions/utils'
import {
    areLinkedInPostIdentitiesEqual,
    getLinkedInActivityIdFromValue,
    getLinkedInActivityPostUrlFromValue,
} from '../utils/activity-url'
import type { LinkedInServiceInterface } from '../services'
import {
    LinkedInPublicPostFetchError,
    type LinkedInPublicPostFailureReason,
} from '../types'
export {
    LINKEDIN_PUBLIC_POST_ERROR_CODE,
    LINKEDIN_PUBLIC_POST_ERROR_MESSAGE,
    LinkedInPublicPostFetchError,
    type LinkedInPublicPostFailureReason,
} from '../types'

type JsonLdRecord = Record<string, unknown>
type LinkedInPostSaveEntity = Partial<LinkedInContentEntity> & {
    type: 'linkedin'
    external_id: string
    text: string
}
type LinkedInProfileSaveEntity = Partial<LinkedInProfileContentEntity> & {
    type: 'linkedinProfile'
    external_id: string
    title: string
    author_name: string
}

export interface LinkedInPostSaveData {
    entity: LinkedInPostSaveEntity
    profile?: LinkedInProfileSaveEntity
    quotedPostUrl?: string
}

export type LinkedInProfileSaveData = LinkedInProfileSaveEntity
export type LinkedInCompanySaveData = Partial<LinkedInCompanyContentEntity> & {
    type: 'linkedinCompany'
    external_id: string
    title: string
    url: string
    canonical_url: string
}

const UNAVAILABLE_MARKERS = [
    "this page doesn't exist",
    'this page does not exist',
    'this page isn’t available',
    "this page isn't available",
    'content isn’t available',
    "content isn't available",
    'content is unavailable',
    'post is unavailable',
    'page not found',
]

function createPublicPostError(params: {
    reason: LinkedInPublicPostFailureReason
    status?: number
    url?: string
    cause?: unknown
}): LinkedInPublicPostFetchError {
    return new LinkedInPublicPostFetchError(params)
}

function decodeHtmlEntities(value: string): string {
    return value
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&apos;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&#x([0-9a-f]+);/gi, (_match, hex: string) =>
            String.fromCodePoint(Number.parseInt(hex, 16)),
        )
        .replace(/&#([0-9]+);/g, (_match, decimal: string) =>
            String.fromCodePoint(Number.parseInt(decimal, 10)),
        )
}

function normalizeLinkedInPostUrl(input: string): string {
    let parsed: URL
    try {
        parsed = new URL(input.trim())
    } catch (error) {
        throw createPublicPostError({ reason: 'invalid-url', cause: error })
    }

    if (!['http:', 'https:'].includes(parsed.protocol)) {
        throw createPublicPostError({
            reason: 'invalid-url',
            url: input,
        })
    }

    const hostname = parsed.hostname.toLowerCase()
    if (hostname !== 'linkedin.com' && !hostname.endsWith('.linkedin.com')) {
        throw createPublicPostError({
            reason: 'non-linkedin-url',
            url: input,
        })
    }

    parsed.hash = ''
    return parsed.toString()
}

function normalizeUrlValue(value: string, baseUrl: string): string | null {
    const trimmed = value.trim()
    if (!trimmed) {
        return null
    }

    try {
        const parsed = new URL(trimmed, baseUrl)
        if (!['http:', 'https:'].includes(parsed.protocol)) {
            return null
        }
        parsed.hash = ''
        return parsed.toString()
    } catch {
        return null
    }
}

function normalizeExternalUrl(value: string | null | undefined): string | null {
    if (!value?.trim()) {
        return null
    }

    try {
        const parsed = new URL(value.trim())
        parsed.hash = ''
        parsed.search = ''
        parsed.pathname = parsed.pathname.replace(/\/+$/, '') || '/'
        const normalized = parsed.toString().toLowerCase()
        return getLinkedInProfileIdFromUrl(normalized)
            ? getContentIdForUrl(normalized)
            : normalized
    } catch {
        return value.trim().toLowerCase()
    }
}

function getHtmlAttribute(tag: string, attributeName: string): string | null {
    const pattern = new RegExp(
        `${attributeName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`,
        'i',
    )
    const match = tag.match(pattern)
    const value = match?.[1] ?? match?.[2] ?? match?.[3]
    return value ? decodeHtmlEntities(value).trim() : null
}

function extractMetaContent(html: string, names: string[]): string | null {
    const wantedNames = new Set(names.map((name) => name.toLowerCase()))
    const metaRegex = /<meta\b[^>]*>/gi
    for (const match of html.matchAll(metaRegex)) {
        const tag = match[0] ?? ''
        const name =
            getHtmlAttribute(tag, 'property') ?? getHtmlAttribute(tag, 'name')
        if (!name || !wantedNames.has(name.toLowerCase())) {
            continue
        }
        const content = getHtmlAttribute(tag, 'content')
        if (content) {
            return content
        }
    }

    return null
}

function extractJsonLdScriptBodies(html: string): string[] {
    const scriptRegex = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi
    const bodies: string[] = []
    for (const match of html.matchAll(scriptRegex)) {
        const attributes = match[1] ?? ''
        const type = getHtmlAttribute(attributes, 'type')
        if (type?.toLowerCase() !== 'application/ld+json') {
            continue
        }
        const body = match[2]?.trim()
        if (body) {
            bodies.push(body)
        }
    }
    return bodies
}

function parseJsonLdBodies(bodies: string[]): {
    parsed: unknown[]
    malformedCount: number
} {
    const parsed: unknown[] = []
    let malformedCount = 0

    for (const body of bodies) {
        let parsedBody: unknown
        try {
            parsedBody = JSON.parse(body.replace(/^\uFEFF/, ''))
        } catch {
            try {
                parsedBody = JSON.parse(
                    decodeHtmlEntities(body).replace(/^\uFEFF/, ''),
                )
            } catch {
                parsedBody = null
            }
        }

        if (parsedBody == null) {
            malformedCount += 1
        } else {
            parsed.push(parsedBody)
        }
    }

    return { parsed, malformedCount }
}

function isRecord(value: unknown): value is JsonLdRecord {
    return value != null && typeof value === 'object' && !Array.isArray(value)
}

function flattenJsonLdNodes(value: unknown): JsonLdRecord[] {
    if (Array.isArray(value)) {
        return value.flatMap(flattenJsonLdNodes)
    }

    if (!isRecord(value)) {
        return []
    }

    return [
        value,
        ...flattenJsonLdNodes(value['@graph']),
        ...flattenJsonLdNodes(value.mainEntity),
        ...flattenJsonLdNodes(value.hasPart),
    ]
}

function hasJsonLdType(value: unknown, typeName: string): boolean {
    if (Array.isArray(value)) {
        return value.some((item) => hasJsonLdType(item, typeName))
    }
    return (
        typeof value === 'string' &&
        value.toLowerCase() === typeName.toLowerCase()
    )
}

function getStringField(record: JsonLdRecord, field: string): string | null {
    const value = record[field]
    return typeof value === 'string' && value.trim() ? value.trim() : null
}

function getNumberField(record: JsonLdRecord, field: string): number | null {
    const value = record[field]
    if (typeof value === 'number' && Number.isFinite(value)) {
        return value
    }
    if (typeof value === 'string') {
        const parsed = Number.parseInt(value.replace(/,/g, ''), 10)
        return Number.isFinite(parsed) ? parsed : null
    }
    return null
}

function getFirstStringFromValue(value: unknown): string | null {
    if (typeof value === 'string' && value.trim()) {
        return value.trim()
    }
    if (Array.isArray(value)) {
        for (const item of value) {
            const nested = getFirstStringFromValue(item)
            if (nested) {
                return nested
            }
        }
    }
    if (isRecord(value)) {
        for (const field of ['url', 'contentUrl', 'embedUrl', 'thumbnailUrl']) {
            const fieldValue = getFirstStringFromValue(value[field])
            if (fieldValue) {
                return fieldValue
            }
        }
    }
    return null
}

function collectUrlsFromValue(value: unknown, baseUrl: string): string[] {
    const urls: string[] = []
    const seen = new Set<string>()

    const addUrl = (candidate: string | null) => {
        if (!candidate) {
            return
        }
        const normalized = normalizeUrlValue(candidate, baseUrl)
        if (!normalized || seen.has(normalized)) {
            return
        }
        seen.add(normalized)
        urls.push(normalized)
    }

    const visit = (candidate: unknown): void => {
        if (typeof candidate === 'string') {
            addUrl(candidate)
            return
        }
        if (Array.isArray(candidate)) {
            candidate.forEach(visit)
            return
        }
        if (!isRecord(candidate)) {
            return
        }
        for (const field of ['url', 'contentUrl', 'thumbnailUrl']) {
            visit(candidate[field])
        }
    }

    visit(value)
    return urls
}

function collectVideoEntries(
    value: unknown,
    baseUrl: string,
): SocialPostMediaEntry[] {
    const entries: SocialPostMediaEntry[] = []
    const seen = new Set<string>()

    const visit = (candidate: unknown): void => {
        if (Array.isArray(candidate)) {
            candidate.forEach(visit)
            return
        }
        if (!isRecord(candidate)) {
            return
        }

        const isVideo = hasJsonLdType(candidate['@type'], 'VideoObject')
        const originalUrl = getFirstStringFromValue(
            candidate.contentUrl ?? candidate.embedUrl ?? candidate.url,
        )
        const normalizedOriginalUrl = originalUrl
            ? normalizeUrlValue(originalUrl, baseUrl)
            : null

        if (
            isVideo &&
            normalizedOriginalUrl &&
            !seen.has(normalizedOriginalUrl)
        ) {
            seen.add(normalizedOriginalUrl)
            const thumbnailUrl = getFirstStringFromValue(
                candidate.thumbnailUrl ??
                    candidate.thumbnail ??
                    candidate.image,
            )
            const normalizedThumbnailUrl = thumbnailUrl
                ? normalizeUrlValue(thumbnailUrl, baseUrl)
                : null
            entries.push({
                type: 'video',
                original_url: normalizedOriginalUrl,
                ...(normalizedThumbnailUrl
                    ? {
                          thumbnail: {
                              type: 'image',
                              original_url: normalizedThumbnailUrl,
                          },
                      }
                    : {}),
            })
        }

        visit(candidate.video)
        visit(candidate.associatedMedia)
        visit(candidate.hasPart)
    }

    visit(value)
    return entries
}

function stripHtmlForMarkerSearch(html: string): string {
    return decodeHtmlEntities(html.replace(/<[^>]+>/g, ' '))
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase()
}

function htmlHasUnavailableMarker(html: string): boolean {
    const text = stripHtmlForMarkerSearch(html)
    return UNAVAILABLE_MARKERS.some((marker) => text.includes(marker))
}

function deriveLinkedInHandle(profileUrl: string | null): string | undefined {
    if (!profileUrl) {
        return undefined
    }

    try {
        const parsed = new URL(profileUrl)
        const parts = parsed.pathname
            .split('/')
            .map((part) => decodeURIComponent(part.trim()))
            .filter(Boolean)
        const typedProfileIndex = parts.findIndex((part) =>
            ['in', 'company', 'school'].includes(part.toLowerCase()),
        )
        const handle =
            typedProfileIndex >= 0
                ? parts[typedProfileIndex + 1]
                : parts[parts.length - 1]
        return handle?.trim() || undefined
    } catch {
        return undefined
    }
}

function getAuthorRecord(posting: JsonLdRecord): JsonLdRecord | null {
    for (const author of [posting.author, posting.creator, posting.publisher]) {
        if (Array.isArray(author)) {
            const record = author.find(isRecord)
            if (record) {
                return record
            }
            continue
        }
        if (isRecord(author)) {
            return author
        }
    }

    return null
}

function getAuthorFollowerCount(author: JsonLdRecord | null): number | null {
    if (!author) {
        return null
    }

    const directFollowerCount = getNumberField(author, 'followerCount')
    if (directFollowerCount != null) {
        return directFollowerCount
    }

    const stats = Array.isArray(author.interactionStatistic)
        ? author.interactionStatistic
        : [author.interactionStatistic]
    for (const stat of stats) {
        if (!isRecord(stat)) {
            continue
        }
        const interactionName = `${
            getFirstStringFromValue(stat.interactionType) ?? ''
        } ${getFirstStringFromValue(stat.name) ?? ''}`.toLowerCase()
        if (!interactionName.includes('follow')) {
            continue
        }
        const count = getNumberField(stat, 'userInteractionCount')
        if (count != null) {
            return count
        }
    }

    return null
}

function getPublishedAt(posting: JsonLdRecord): number | undefined {
    const value =
        getStringField(posting, 'datePublished') ??
        getStringField(posting, 'dateCreated') ??
        getStringField(posting, 'uploadDate')
    if (!value) {
        return undefined
    }
    const parsed = Date.parse(value)
    return Number.isFinite(parsed) ? parsed : undefined
}

function buildPostMedia(
    posting: JsonLdRecord,
    baseUrl: string,
): SocialPostMediaEntry[] {
    const imageEntries = collectUrlsFromValue(
        posting.image ?? posting.imageUrl,
        baseUrl,
    ).map(
        (url): SocialPostMediaEntry => ({
            type: 'image',
            original_url: url,
        }),
    )

    const videoSource = hasJsonLdType(
        posting['@type'] ?? posting.type,
        'VideoObject',
    )
        ? [posting, posting.video, posting.associatedMedia, posting.hasPart]
        : (posting.video ?? posting.associatedMedia ?? posting.hasPart)
    const videoEntries = collectVideoEntries(videoSource, baseUrl)

    const seen = new Set<string>()
    return [...imageEntries, ...videoEntries].filter((entry) => {
        const key = `${entry.type}:${entry.original_url ?? ''}`
        if (!entry.original_url || seen.has(key)) {
            return false
        }
        seen.add(key)
        return true
    })
}

function buildComputedFields(posting: JsonLdRecord): Record<string, unknown> {
    const computed: Record<string, unknown> = {
        source: 'linkedin-public-json-ld',
    }

    const commentCount = getNumberField(posting, 'commentCount')
    if (commentCount != null) {
        computed.comment_count = commentCount
    }

    if (posting.interactionStatistic !== undefined) {
        computed.interaction_statistic = posting.interactionStatistic
    }

    return computed
}

function isResharedPostTag(tag: string): boolean {
    return (
        getHtmlAttribute(tag, 'data-test-id') === 'feed-reshare-content' ||
        getHtmlAttribute(tag, 'aria-label')?.toLowerCase() ===
            'reshared post' ||
        getHtmlAttribute(tag, 'class')?.includes('feed-reshare-content') ===
            true
    )
}

function extractResharedPostUrlFromHtml(html: string): string | undefined {
    const articleRegex = /<article\b[^>]*>/gi
    for (const match of html.matchAll(articleRegex)) {
        const tag = match[0] ?? ''
        if (!isResharedPostTag(tag)) {
            continue
        }

        for (const attributeName of [
            'data-attributed-urn',
            'data-activity-urn',
        ]) {
            const quotedPostUrl = getLinkedInActivityPostUrlFromValue(
                getHtmlAttribute(tag, attributeName),
            )
            if (quotedPostUrl) {
                return quotedPostUrl
            }
        }
    }

    return undefined
}

function getPrimaryPostQuoteSearchHtml(html: string): string {
    const relatedPostsSectionIndex = html.search(
        /<section\b(?=[^>]*\brelated-posts\b)[^>]*>/i,
    )
    if (relatedPostsSectionIndex >= 0) {
        return html.slice(0, relatedPostsSectionIndex)
    }

    const relatedPostsHeadingIndex = html.search(
        /<h2\b[^>]*>\s*More Relevant Posts\s*<\/h2>/i,
    )
    if (relatedPostsHeadingIndex >= 0) {
        return html.slice(0, relatedPostsHeadingIndex)
    }

    return html
}

function extractMiniUpdateQuotedPostUrlFromHtml(
    html: string,
): string | undefined {
    const anchorRegex = /<a\b[^>]*>/gi
    for (const match of html.matchAll(anchorRegex)) {
        const tag = match[0] ?? ''
        const className = getHtmlAttribute(tag, 'class')
        if (
            className?.includes(
                'update-components-mini-update-v2__link-to-details-page',
            ) !== true
        ) {
            continue
        }

        const quotedPostUrl = getLinkedInActivityPostUrlFromValue(
            getHtmlAttribute(tag, 'href'),
        )
        if (quotedPostUrl) {
            return quotedPostUrl
        }
    }

    return undefined
}

function extractQuotedLinkedInPostUrl(params: {
    html: string
    requestUrl: string
    postIdentity: string
}): string | undefined {
    const quoteSearchHtml = getPrimaryPostQuoteSearchHtml(params.html)
    const resharedPostUrl = extractResharedPostUrlFromHtml(quoteSearchHtml)
    if (resharedPostUrl) {
        return resharedPostUrl
    }

    const miniUpdatePostUrl =
        extractMiniUpdateQuotedPostUrlFromHtml(quoteSearchHtml)
    if (
        miniUpdatePostUrl &&
        !areLinkedInPostIdentitiesEqual(miniUpdatePostUrl, params.requestUrl) &&
        !areLinkedInPostIdentitiesEqual(miniUpdatePostUrl, params.postIdentity)
    ) {
        return miniUpdatePostUrl
    }

    return undefined
}

export function extractLinkedInPostSaveDataFromHtml(params: {
    url: string
    html: string
}): LinkedInPostSaveData {
    const url = normalizeLinkedInPostUrl(params.url)
    const html = params.html
    if (!html.trim()) {
        throw createPublicPostError({ reason: 'empty-response', url })
    }

    const jsonLdBodies = extractJsonLdScriptBodies(html)
    if (jsonLdBodies.length === 0) {
        throw createPublicPostError({
            reason: htmlHasUnavailableMarker(html)
                ? 'unavailable-marker'
                : 'missing-json-ld',
            url,
        })
    }

    const { parsed, malformedCount } = parseJsonLdBodies(jsonLdBodies)
    const nodes = parsed.flatMap(flattenJsonLdNodes)
    const posting =
        nodes.find((node) =>
            hasJsonLdType(node['@type'] ?? node.type, 'SocialMediaPosting'),
        ) ??
        nodes.find((node) =>
            hasJsonLdType(node['@type'] ?? node.type, 'VideoObject'),
        )

    if (!posting) {
        throw createPublicPostError({
            reason:
                malformedCount === jsonLdBodies.length
                    ? 'malformed-json-ld'
                    : htmlHasUnavailableMarker(html)
                      ? 'unavailable-marker'
                      : 'missing-social-media-posting',
            url,
        })
    }

    const articleBody =
        getStringField(posting, 'articleBody') ??
        getStringField(posting, 'text') ??
        getStringField(posting, 'description')
    if (!articleBody) {
        throw createPublicPostError({
            reason: 'missing-article-body',
            url,
        })
    }

    const headline =
        getStringField(posting, 'headline') ??
        getStringField(posting, 'name') ??
        articleBody.split(/\s+/).slice(0, 12).join(' ')
    const rawPostIdentity =
        getStringField(posting, '@id') ??
        getStringField(posting, 'id') ??
        getStringField(posting, 'url')
    const normalizedPostIdentity = rawPostIdentity
        ? normalizeUrlValue(rawPostIdentity, url)
        : null
    const embedPostIdentity = normalizeUrlValue(
        getStringField(posting, 'embedUrl') ?? '',
        url,
    )
    const postIdentity =
        normalizedPostIdentity ??
        getLinkedInActivityIdFromValue(embedPostIdentity) ??
        getLinkedInActivityIdFromValue(url) ??
        normalizeUrlValue(getStringField(posting, 'contentUrl') ?? '', url) ??
        url
    const author = getAuthorRecord(posting)
    const authorName = author ? getStringField(author, 'name') : null
    const rawAuthorUrl = author
        ? getFirstStringFromValue(author.url ?? author['@id'])
        : null
    const authorUrl = rawAuthorUrl
        ? normalizeExternalUrl(normalizeUrlValue(rawAuthorUrl, url))
        : null
    const authorHandle = deriveLinkedInHandle(authorUrl)
    const authorId =
        normalizeExternalUrl(
            author ? getFirstStringFromValue(author['@id']) : null,
        ) ??
        authorUrl ??
        authorHandle
    const authorAvatarUrl = author
        ? normalizeUrlValue(
              getFirstStringFromValue(author.image ?? author.imageUrl) ?? '',
              authorUrl ?? url,
          )
        : null
    const authorFollowerCount = getAuthorFollowerCount(author)
    const ogDescription = extractMetaContent(html, [
        'og:description',
        'twitter:description',
        'description',
    ])
    const media = buildPostMedia(posting, url)
    const quotedPostUrl = extractQuotedLinkedInPostUrl({
        html,
        requestUrl: url,
        postIdentity,
    })

    const publishedAt = getPublishedAt(posting)
    const entity: LinkedInPostSaveEntity = {
        type: 'linkedin',
        external_id: `linkedIn:${postIdentity}`,
        url,
        title: headline,
        headline,
        text: articleBody,
        article_body: articleBody,
        ...(ogDescription ? { og_description: ogDescription } : {}),
        ...(authorName ? { author_name: authorName } : {}),
        ...(authorHandle ? { author_handle: authorHandle } : {}),
        ...(authorId ? { author_id: authorId } : {}),
        ...(authorUrl ? { author_url: authorUrl } : {}),
        ...(authorAvatarUrl ? { author_avatar_url: authorAvatarUrl } : {}),
        ...(authorFollowerCount != null
            ? { author_follower_count: authorFollowerCount }
            : {}),
        ...(publishedAt != null ? { published_at: publishedAt } : {}),
        ...(media.length > 0 ? { media } : {}),
        computed: buildComputedFields(posting),
    }

    const profileExternalId = authorUrl ?? authorId
    const profileMedia: AvatarMediaEntry[] = authorAvatarUrl
        ? [{ type: 'avatar', original_url: authorAvatarUrl }]
        : []
    const profile =
        profileExternalId && authorName
            ? ({
                  type: 'linkedinProfile',
                  external_id: profileExternalId,
                  title: authorName,
                  author_name: authorName,
                  ...(authorHandle ? { author_handle: authorHandle } : {}),
                  ...(authorId ? { author_id: authorId } : {}),
                  ...(authorUrl ? { url: authorUrl } : {}),
                  ...(authorAvatarUrl
                      ? { author_avatar_url: authorAvatarUrl }
                      : {}),
                  ...(authorFollowerCount != null
                      ? { follower_count: authorFollowerCount }
                      : {}),
                  ...(profileMedia.length > 0 ? { media: profileMedia } : {}),
              } satisfies LinkedInProfileSaveEntity)
            : undefined

    return {
        entity,
        ...(profile ? { profile } : {}),
        ...(quotedPostUrl ? { quotedPostUrl } : {}),
    }
}

export function extractLinkedInProfileSaveDataFromHtml(params: {
    url: string
    html: string
}): LinkedInProfileSaveData {
    const url = normalizeLinkedInPostUrl(params.url)
    const html = params.html
    if (!html.trim()) {
        throw createPublicPostError({ reason: 'empty-response', url })
    }

    const jsonLdBodies = extractJsonLdScriptBodies(html)
    if (jsonLdBodies.length === 0) {
        throw createPublicPostError({
            reason: htmlHasUnavailableMarker(html)
                ? 'unavailable-marker'
                : 'missing-json-ld',
            url,
        })
    }

    const { parsed, malformedCount } = parseJsonLdBodies(jsonLdBodies)
    const profile = parsed
        .flatMap(flattenJsonLdNodes)
        .find((node) => hasJsonLdType(node['@type'] ?? node.type, 'Person'))
    if (!profile) {
        throw createPublicPostError({
            reason:
                malformedCount === jsonLdBodies.length
                    ? 'malformed-json-ld'
                    : 'missing-social-media-posting',
            url,
        })
    }

    const authorName = getStringField(profile, 'name')
    const rawProfileUrl = getFirstStringFromValue(
        profile.url ?? profile.sameAs ?? profile['@id'],
    )
    const profileUrl = normalizeExternalUrl(
        rawProfileUrl ? normalizeUrlValue(rawProfileUrl, url) : url,
    )
    if (!authorName || !profileUrl) {
        throw createPublicPostError({
            reason: 'missing-social-media-posting',
            url,
        })
    }

    const authorHandle = deriveLinkedInHandle(profileUrl)
    const authorAvatarUrl = normalizeUrlValue(
        getFirstStringFromValue(profile.image ?? profile.imageUrl) ?? '',
        profileUrl,
    )
    const description =
        getStringField(profile, 'description') ??
        extractMetaContent(html, [
            'og:description',
            'twitter:description',
            'description',
        ]) ??
        undefined
    const followerCount = getAuthorFollowerCount(profile)
    const media: AvatarMediaEntry[] = authorAvatarUrl
        ? [{ type: 'avatar', original_url: authorAvatarUrl }]
        : []

    return {
        type: 'linkedinProfile',
        external_id: profileUrl,
        title: authorName,
        author_name: authorName,
        ...(authorHandle ? { author_handle: authorHandle } : {}),
        author_id: profileUrl,
        url: profileUrl,
        ...(description ? { description } : {}),
        ...(authorAvatarUrl ? { author_avatar_url: authorAvatarUrl } : {}),
        ...(followerCount != null ? { follower_count: followerCount } : {}),
        ...(media.length > 0 ? { media } : {}),
    }
}

export async function getLinkedInPostSaveData(
    inputUrl: string,
    service: LinkedInServiceInterface,
): Promise<LinkedInPostSaveData> {
    const url = normalizeLinkedInPostUrl(inputUrl)
    return service.fetchPublicPost(url)
}

export async function getLinkedInCompanySaveData(
    inputUrl: string,
    service: LinkedInServiceInterface,
): Promise<LinkedInCompanySaveData> {
    const url = normalizeLinkedInPostUrl(inputUrl)
    return service.fetchPublicCompany(url)
}

export async function getLinkedInProfileSaveData(
    inputUrl: string,
    service: LinkedInServiceInterface,
): Promise<LinkedInProfileSaveData> {
    const url = normalizeLinkedInPostUrl(inputUrl)
    const html = await service.fetchPublicPostHtml(url)
    return extractLinkedInProfileSaveDataFromHtml({ url, html })
}
