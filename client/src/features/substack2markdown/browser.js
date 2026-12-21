import * as cheerio from 'cheerio'
import { XMLParser } from 'fast-xml-parser'
import { marked } from 'marked'
import TurndownService from 'turndown'

const DEFAULT_KEYWORDS = ['about', 'archive', 'podcast']
const DEFAULT_HEADERS = {
    'user-agent':
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 ' +
        '(KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36',
    accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
}

function toArray(value) {
    if (value === undefined || value === null) {
        return []
    }
    return Array.isArray(value) ? value : [value]
}

function parseUrl(url) {
    try {
        return new URL(url)
    } catch {
        return null
    }
}

function uniqueStrings(values) {
    return [
        ...new Set(
            values.filter((value) => typeof value === 'string' && value.trim()),
        ),
    ]
}

class SubstackHttpError extends Error {
    constructor(status, url) {
        super(`HTTP ${status} fetching ${url}`)
        this.status = status
    }
}

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms))
}

function xmlText(value) {
    if (typeof value === 'string') return value.trim()
    if (value == null) return ''
    if (typeof value === 'number' || typeof value === 'boolean')
        return String(value)
    if (typeof value === 'object') {
        const cdata = value['#cdata']
        if (typeof cdata === 'string') return cdata.trim()
        const text = value['#text']
        if (typeof text === 'string') return text.trim()
    }
    return ''
}

function normalizeDateText(value) {
    const text = xmlText(value)
    if (!text) return ''
    const parsed = new Date(text)
    return Number.isNaN(parsed.getTime()) ? text : parsed.toISOString()
}

function collectLocs(node, locs = []) {
    if (!node || typeof node !== 'object') {
        return locs
    }

    if (typeof node.loc === 'string') {
        locs.push(node.loc)
    } else if (Array.isArray(node.loc)) {
        locs.push(...node.loc.filter((item) => typeof item === 'string'))
    }

    for (const value of Object.values(node)) {
        if (Array.isArray(value)) {
            for (const item of value) {
                collectLocs(item, locs)
            }
        } else if (value && typeof value === 'object') {
            collectLocs(value, locs)
        }
    }

    return locs
}

function normalizeFeedUrl(publicationUrl) {
    return new URL('/feed', publicationUrl).toString()
}

function normalizeSitemapUrl(publicationUrl) {
    return new URL('/sitemap.xml', publicationUrl).toString()
}

function normalizeArtifactUrl(value, fallbackUrl) {
    const parsed = parseUrl(value || fallbackUrl)
    if (!parsed) return fallbackUrl
    parsed.hash = ''
    return parsed.toString()
}

function contentTextFromHtml(html) {
    return cheerio.load(html).text().replace(/\s+/g, ' ').trim()
}

function firstString(...values) {
    for (const value of values) {
        if (typeof value === 'string' && value.trim()) return value.trim()
    }
    return ''
}

function parseFeedItems(xml) {
    const parser = new XMLParser({
        ignoreAttributes: false,
        attributeNamePrefix: '',
        textNodeName: '#text',
    })
    const parsed = parser.parse(xml)
    const channel = parsed?.rss?.channel
    const atomFeed = parsed?.feed
    const rssItems = toArray(channel?.item)
    const atomItems = toArray(atomFeed?.entry)
    const items = rssItems.length > 0 ? rssItems : atomItems

    return {
        parsed,
        publicationTitle: xmlText(channel?.title ?? atomFeed?.title),
        generator: xmlText(channel?.generator ?? atomFeed?.generator),
        items: items.flatMap((item) => {
            const atomLink = toArray(item.link).find((link) => {
                if (typeof link === 'string') return link.startsWith('http')
                return link?.href && (!link.rel || link.rel === 'alternate')
            })
            const link =
                xmlText(item.link) ||
                (typeof atomLink === 'string' ? atomLink : atomLink?.href) ||
                ''
            if (!link) return []
            const authorCandidate = toArray(item.author)[0]
            const author =
                xmlText(item['dc:creator']) ||
                xmlText(authorCandidate?.name) ||
                xmlText(authorCandidate) ||
                ''
            return [
                {
                    url: normalizeArtifactUrl(link, link),
                    title: xmlText(item.title),
                    description: xmlText(
                        item.description ?? item.summary ?? item.subtitle,
                    ),
                    publishedText: normalizeDateText(
                        item.pubDate ?? item.published ?? item.updated,
                    ),
                    author,
                    externalId: xmlText(item.guid ?? item.id),
                    raw: item,
                },
            ]
        }),
    }
}

function looksLikeSubstackFeed(xml, rootUrl, parsedFeed) {
    const lowerXml = xml.toLowerCase()
    if (
        lowerXml.includes('substack') ||
        lowerXml.includes('substackcdn.com') ||
        lowerXml.includes('substack.com')
    ) {
        return true
    }

    const root = new URL(rootUrl)
    return parsedFeed.items.some((item) => {
        const parsed = parseUrl(item.url)
        return (
            parsed &&
            parsed.hostname === root.hostname &&
            parsed.pathname.split('/').includes('p')
        )
    })
}

export function resolveImageUrl(url) {
    if (!url.startsWith('https://substackcdn.com/image/fetch/')) {
        return url
    }

    const match = url.match(/\/(https?%3A%2F%2F.+)$/i)
    return match ? decodeURIComponent(match[1]) : url
}

export function cleanLinkedImages(markdown) {
    return markdown.replace(/\[!\[(.*?)\]\((.*?)\)\]\(.*?\)/g, '![$1]($2)')
}

export function countImagesInMarkdown(markdown) {
    const cleaned = cleanLinkedImages(markdown)
    return [...cleaned.matchAll(/!\[.*?\]\((.*?)\)/g)].length
}

export function isPostUrl(url) {
    const parsed = parseUrl(url)
    return parsed
        ? parsed.pathname.split('/').includes('p')
        : url.includes('/p/')
}

export function getPublicationUrl(url) {
    const parsed = new URL(url)
    return `${parsed.protocol}//${parsed.host}/`
}

export function getPostSlug(url) {
    const parsed = parseUrl(url)
    const pathname = parsed ? parsed.pathname : url
    const match = pathname.match(/\/p\/([^/?#]+)/)
    return match ? decodeURIComponent(match[1]) : 'unknown_post'
}

export function extractMainPart(url) {
    const parsed = new URL(url)
    const parts = parsed.hostname.split('.')
    return parts[0] === 'www' && parts.length > 1 ? parts[1] : parts[0]
}

export function getFilenameFromUrl(url, filetype = '.md') {
    const extension = filetype.startsWith('.') ? filetype : `.${filetype}`
    const parsed = parseUrl(url)
    const pathname = parsed
        ? parsed.pathname
        : url.split('?')[0].replace(/\/$/, '')
    const lastPathPart = pathname.split('/').filter(Boolean).pop()
    const slug = decodeURIComponent(lastPathPart || 'unknown_post').replace(
        /[<>:"/\\|?*]/g,
        '',
    )
    return `${slug || 'unknown_post'}${extension}`
}

export function htmlToMarkdown(htmlContent) {
    if (typeof htmlContent !== 'string') {
        throw new TypeError('htmlContent must be a string')
    }

    const turndown = new TurndownService({
        headingStyle: 'atx',
        codeBlockStyle: 'fenced',
        bulletListMarker: '-',
    })
    return turndown.turndown(htmlContent)
}

export function markdownToHtml(markdown) {
    return marked.parse(markdown)
}

export function combineMetadataAndContent({
    title,
    subtitle = '',
    date = 'Date not found',
    author = '',
    coverImage = '',
    likeCount = '0',
    content,
    frontmatterFormat = 'legacy',
}) {
    if (typeof title !== 'string') {
        throw new TypeError('title must be a string')
    }
    if (typeof content !== 'string') {
        throw new TypeError('content must be a string')
    }

    if (frontmatterFormat === 'mdx') {
        const lines = ['---', `title: ${JSON.stringify(title)}`]
        if (subtitle) {
            lines.push(`subtitle: ${JSON.stringify(subtitle)}`)
        }
        lines.push(`date: ${JSON.stringify(date)}`)
        lines.push(`author: ${JSON.stringify(author)}`)
        if (coverImage) {
            lines.push(`image: ${JSON.stringify(coverImage)}`)
        }
        lines.push('---', '', content)
        return lines.join('\n')
    }

    let displayDate = date
    if (date && date !== 'Date not found') {
        const parsedDate = new Date(date)
        if (!Number.isNaN(parsedDate.getTime())) {
            displayDate = parsedDate.toLocaleDateString('en-US', {
                month: 'short',
                day: '2-digit',
                year: 'numeric',
                timeZone: 'UTC',
            })
        }
    }

    let metadata = `# ${title}\n\n`
    if (subtitle) {
        metadata += `## ${subtitle}\n\n`
    }
    metadata += `**${displayDate}**\n\n`
    metadata += `**Likes:** ${likeCount}\n\n`
    return metadata + content
}

export function extractPostData(htmlOrCheerio, url = '', options = {}) {
    const $ =
        typeof htmlOrCheerio === 'function'
            ? htmlOrCheerio
            : cheerio.load(htmlOrCheerio)

    const titleElement = $('h1.post-title, h2').first()
    const title = titleElement.length ? titleElement.text().trim() : 'Untitled'
    const subtitle = $('h3.subtitle, div.subtitle-HEEcLo').first().text().trim()

    let date = ''
    let author = ''
    let coverImage = ''
    let canonicalUrl = ''
    let description = ''

    canonicalUrl =
        $('link[rel="canonical"]').first().attr('href') ||
        $('meta[property="og:url"]').first().attr('content') ||
        ''
    description =
        $('meta[name="description"]').first().attr('content') ||
        $('meta[property="og:description"]').first().attr('content') ||
        ''

    for (const script of $('script[type="application/ld+json"]').toArray()) {
        const rawJson = $(script).text().trim()
        if (!rawJson) {
            continue
        }

        try {
            const parsedJson = JSON.parse(rawJson)
            const jsonObjects = toArray(parsedJson)
            const metadata = jsonObjects.find(
                (item) =>
                    item && typeof item === 'object' && item.datePublished,
            )
            if (!metadata) {
                continue
            }

            if (metadata.datePublished) {
                const parsedDate = new Date(metadata.datePublished)
                date = Number.isNaN(parsedDate.getTime())
                    ? ''
                    : parsedDate.toISOString().slice(0, 10)
            }

            const authors = toArray(metadata.author)
            const firstAuthor = authors[0]
            if (firstAuthor && typeof firstAuthor === 'object') {
                author = firstAuthor.name || ''
            } else if (typeof firstAuthor === 'string') {
                author = firstAuthor
            }

            const images = toArray(metadata.image)
            const firstImage = images[0]
            if (firstImage && typeof firstImage === 'object') {
                coverImage = firstImage.url || ''
            } else if (typeof firstImage === 'string') {
                coverImage = firstImage
            }
            break
        } catch {
            // Keep trying later ld+json blocks.
        }
    }

    const likeLabel = $('div.like-button-container button div.label')
        .first()
        .text()
        .trim()
    const likeCount = /^\d+$/.test(likeLabel) ? likeLabel : '0'
    const contentElement = $('div.available-content').first()
    const contentHtml = contentElement.length ? $.html(contentElement) : ''
    const contentMarkdown = htmlToMarkdown(contentHtml)

    const mdContent = combineMetadataAndContent({
        title,
        subtitle,
        date: date || 'Date not found',
        author,
        coverImage,
        likeCount,
        content: contentMarkdown,
        frontmatterFormat: options.frontmatterFormat || 'legacy',
    })

    return {
        title,
        subtitle,
        description,
        author,
        date: date || 'Date not found',
        coverImage,
        likeCount,
        mdContent,
        hasContent: contentElement.length > 0,
        canonicalUrl,
        url,
    }
}

export function parseSubstackFeed(xml, publicationUrl) {
    const parsedFeed = parseFeedItems(xml)
    return {
        publicationUrl: getPublicationUrl(publicationUrl),
        publicationTitle: parsedFeed.publicationTitle,
        generator: parsedFeed.generator,
        items: parsedFeed.items,
    }
}

export function verifySubstackFeedXml(xml, publicationUrl) {
    try {
        const parsedFeed = parseFeedItems(xml)
        if (parsedFeed.items.length === 0) {
            return {
                ok: false,
                publicationUrl: getPublicationUrl(publicationUrl),
                reason: 'Substack feed contains no posts',
            }
        }
        if (!looksLikeSubstackFeed(xml, publicationUrl, parsedFeed)) {
            return {
                ok: false,
                publicationUrl: getPublicationUrl(publicationUrl),
                publicationTitle: parsedFeed.publicationTitle,
                reason: 'Feed does not look like a Substack publication',
            }
        }
        return {
            ok: true,
            publicationUrl: getPublicationUrl(publicationUrl),
            publicationTitle: parsedFeed.publicationTitle,
        }
    } catch (error) {
        return {
            ok: false,
            publicationUrl: getPublicationUrl(publicationUrl),
            reason:
                error instanceof Error
                    ? error.message
                    : 'Failed to parse Substack feed',
        }
    }
}

export async function verifySubstackPublication(input) {
    const publicationUrl = getPublicationUrl(input.url)
    const fetchImpl = input.fetchImpl || fetch
    const response = await fetchImpl(normalizeFeedUrl(publicationUrl), {
        headers: {
            accept: 'application/rss+xml,application/xml,text/xml,*/*;q=0.8',
            ...(input.headers || {}),
        },
        credentials: input.credentials,
    })
    if (!response.ok) {
        return {
            ok: false,
            publicationUrl,
            reason: `Failed to fetch feed (status ${response.status})`,
        }
    }
    return verifySubstackFeedXml(await response.text(), publicationUrl)
}

export function artifactFromHtml(params) {
    const post = extractPostData(params.html, params.url, {
        frontmatterFormat: params.frontmatterFormat || 'legacy',
    })
    if (post.title === 'Untitled' || !post.hasContent) {
        return null
    }

    const feedItem = params.feedItem || {}
    const markdown = cleanLinkedImages(post.mdContent)
    const cleanedHtml = markdownToHtml(markdown)
    const canonicalUrl = normalizeArtifactUrl(
        firstString(post.canonicalUrl, feedItem.url, params.url),
        params.url,
    )

    return {
        url: normalizeArtifactUrl(params.url, params.url),
        canonicalUrl,
        title: post.title,
        subtitle: post.subtitle || undefined,
        description:
            firstString(post.description, feedItem.description) || undefined,
        author: firstString(post.author, feedItem.author) || undefined,
        publishedText:
            firstString(post.date, feedItem.publishedText) || undefined,
        coverImage: post.coverImage || undefined,
        likeCount: post.likeCount,
        markdown,
        cleanedHtml,
        cleanedText: contentTextFromHtml(cleanedHtml),
        externalId: firstString(feedItem.externalId, canonicalUrl) || undefined,
        sourceMetadata: {
            sourcePlatform: 'substack',
            feedItem,
        },
    }
}

export class SubstackArtifactScraper {
    constructor(options) {
        if (!options?.url) {
            throw new Error('A Substack url is required')
        }

        if (
            !['legacy', 'mdx'].includes(options.frontmatterFormat || 'legacy')
        ) {
            throw new Error("frontmatterFormat must be 'legacy' or 'mdx'")
        }

        this.originalUrl = options.url
        this.isSinglePost = isPostUrl(options.url)
        this.baseSubstackUrl = this.isSinglePost
            ? getPublicationUrl(options.url)
            : getPublicationUrl(options.url)
        this.writerName =
            options.writerName || extractMainPart(this.baseSubstackUrl)
        this.frontmatterFormat = options.frontmatterFormat || 'legacy'
        this.fetchImpl = options.fetchImpl || fetch
        this.credentials = options.credentials
        this.headers = {
            ...DEFAULT_HEADERS,
            ...(options.headers || {}),
        }
        if (options.cookie) {
            this.headers.cookie = options.cookie
        }
        this.keywords = options.keywords || DEFAULT_KEYWORDS
        this.limit = options.limit ?? 0
        this.since = options.since ?? null
        this.mode =
            options.mode ||
            (this.isSinglePost
                ? 'single-post'
                : this.since
                  ? 'delta'
                  : 'backfill')
    }

    async fetchText(url, init = {}) {
        const response = await this.fetchImpl(url, {
            ...init,
            credentials: this.credentials,
            headers: {
                ...this.headers,
                ...(init.headers || {}),
            },
        })

        if (!response.ok) {
            throw new SubstackHttpError(response.status, url)
        }

        return response.text()
    }

    async verifyPublication() {
        const xml = await this.fetchText(
            normalizeFeedUrl(this.baseSubstackUrl),
            {
                headers: {
                    accept: 'application/rss+xml,application/xml,text/xml,*/*;q=0.8',
                },
            },
        )
        return verifySubstackFeedXml(xml, this.baseSubstackUrl)
    }

    async fetchFeedItems() {
        const xml = await this.fetchText(
            normalizeFeedUrl(this.baseSubstackUrl),
            {
                headers: {
                    accept: 'application/rss+xml,application/xml,text/xml,*/*;q=0.8',
                },
            },
        )
        return parseSubstackFeed(xml, this.baseSubstackUrl)
    }

    async fetchUrlsFromSitemapUrl(url, visited = new Set()) {
        const sitemapUrl = parseUrl(url)
        if (
            sitemapUrl?.origin !== new URL(this.baseSubstackUrl).origin ||
            visited.has(sitemapUrl.href) ||
            visited.size >= 100
        ) {
            return []
        }
        visited.add(sitemapUrl.href)
        const xml = await this.fetchText(sitemapUrl.href, {
            redirect: 'error',
            headers: { accept: 'application/xml,text/xml,*/*;q=0.8' },
        })
        const parser = new XMLParser({ ignoreAttributes: false })
        const parsed = parser.parse(xml)
        const locs = collectLocs(parsed)
        const isSitemapIndex = Boolean(parsed?.sitemapindex)
        const nestedSitemaps = isSitemapIndex
            ? locs
            : locs.filter((loc) => /sitemap/i.test(loc))
        if (nestedSitemaps.length > 0) {
            const nested = []
            for (const sitemapUrl of nestedSitemaps) {
                nested.push(
                    ...(await this.fetchUrlsFromSitemapUrl(
                        sitemapUrl,
                        visited,
                    )),
                )
            }
            return nested
        }
        return locs
    }

    async fetchUrlsFromSitemap() {
        try {
            return uniqueStrings(
                await this.fetchUrlsFromSitemapUrl(
                    normalizeSitemapUrl(this.baseSubstackUrl),
                ),
            )
        } catch {
            return []
        }
    }

    async fetchUrlsFromFeed() {
        try {
            const feed = await this.fetchFeedItems()
            return feed.items.map((item) => item.url).filter(Boolean)
        } catch {
            return []
        }
    }

    filterUrls(urls) {
        const root = new URL(this.baseSubstackUrl)
        return uniqueStrings(urls)
            .filter((url) => {
                const parsed = parseUrl(url)
                return (
                    parsed &&
                    parsed.hostname === root.hostname &&
                    parsed.pathname.split('/').includes('p') &&
                    this.keywords.every(
                        (keyword) => !parsed.pathname.includes(keyword),
                    )
                )
            })
            .map((url) => normalizeArtifactUrl(url, url))
    }

    async getAllPostUrls() {
        if (this.mode === 'single-post' || this.isSinglePost) {
            return [normalizeArtifactUrl(this.originalUrl, this.originalUrl)]
        }

        if (this.mode === 'delta') {
            const feed = await this.fetchFeedItems()
            const sinceMs = this.since ? Date.parse(this.since) : Number.NaN
            return feed.items
                .filter((item) => {
                    if (!Number.isFinite(sinceMs)) return true
                    const publishedMs = item.publishedText
                        ? Date.parse(item.publishedText)
                        : Number.NaN
                    return Number.isFinite(publishedMs)
                        ? publishedMs > sinceMs
                        : true
                })
                .map((item) => item.url)
        }

        const sitemapUrls = this.filterUrls(await this.fetchUrlsFromSitemap())
        const urls =
            sitemapUrls.length > 0
                ? sitemapUrls
                : await this.fetchUrlsFromFeed()
        return this.filterUrls(urls)
    }

    async getUrlHtml(url, maxAttempts = 5) {
        for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
            try {
                const html = await this.fetchText(url)
                const $ = cheerio.load(html)
                const pre = $('body > pre').first().text().toLowerCase()
                if (pre.includes('too many requests')) {
                    throw new SubstackHttpError(429, url)
                }
                return $('h2.paywall-title').length ? null : html
            } catch (error) {
                if (
                    !(error instanceof SubstackHttpError) ||
                    error.status !== 429 ||
                    attempt === maxAttempts
                ) {
                    throw error
                }
                const baseDelayMs = 2 ** attempt * 1000
                const jitterMs =
                    Math.random() * 0.4 * baseDelayMs - 0.2 * baseDelayMs
                await sleep(baseDelayMs + jitterMs)
            }
        }

        throw new Error(
            `Failed to fetch page after ${maxAttempts} attempts: ${url}`,
        )
    }

    async scrapeArtifacts(number = this.limit) {
        const feed = await this.fetchFeedItems().catch(() => null)
        const feedItemsByUrl = new Map(
            (feed?.items || []).flatMap((item) => [
                [item.url, item],
                [normalizeArtifactUrl(item.url, item.url), item],
            ]),
        )
        const urls = await this.getAllPostUrls()
        const targetSaves = number > 0 ? number : Number.POSITIVE_INFINITY
        const artifacts = []
        const skipped = []
        let attempted = 0

        for (const url of urls) {
            if (artifacts.length >= targetSaves) break
            attempted += 1
            const html = await this.getUrlHtml(url)
            if (html === null) {
                skipped.push({ url, reason: 'premium_or_inaccessible' })
                continue
            }

            const artifact = artifactFromHtml({
                html,
                url,
                feedItem:
                    feedItemsByUrl.get(url) ||
                    feedItemsByUrl.get(normalizeArtifactUrl(url, url)),
                frontmatterFormat: this.frontmatterFormat,
            })
            if (!artifact) {
                skipped.push({ url, reason: 'extraction_failed' })
                continue
            }
            artifacts.push(artifact)
        }

        return {
            publicationUrl: this.baseSubstackUrl,
            publicationTitle: feed?.publicationTitle,
            mode: this.mode,
            totalUrls: urls.length,
            attempted,
            saved: artifacts.length,
            skipped,
            artifacts,
        }
    }
}

export async function scrapeSubstackArtifacts(options) {
    return new SubstackArtifactScraper(options).scrapeArtifacts(
        options?.limit ?? 0,
    )
}
