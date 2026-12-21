import type { SubstackPostArtifact } from './types'

export type { SubstackPostArtifact } from './types'

export type FrontmatterFormat = 'legacy' | 'mdx'
export type SubstackScrapeMode = 'backfill' | 'delta' | 'single-post'

export interface SubstackFeedItem {
    url: string
    title?: string
    description?: string
    publishedText?: string
    author?: string
    externalId?: string
    raw?: unknown
}

export interface SubstackScrapeResult {
    publicationUrl: string
    publicationTitle?: string
    mode: SubstackScrapeMode
    totalUrls: number
    attempted: number
    saved: number
    skipped: Array<{ url: string; reason: string }>
    artifacts: SubstackPostArtifact[]
}

export interface SubstackVerificationResult {
    ok: boolean
    publicationUrl: string
    publicationTitle?: string
    reason?: string
}

export interface PostData {
    title: string
    subtitle: string
    description?: string
    author: string
    date: string
    coverImage: string
    likeCount: string
    mdContent: string
    hasContent: boolean
    canonicalUrl?: string
    url: string
}

export interface SubstackScraperOptions {
    url: string
    writerName?: string
    frontmatterFormat?: FrontmatterFormat
    fetchImpl?: typeof fetch
    headers?: Record<string, string>
    cookie?: string
    keywords?: string[]
    mode?: SubstackScrapeMode
    limit?: number
    since?: string | null
    credentials?: RequestCredentials
}

export interface ExtractPostDataOptions {
    frontmatterFormat?: FrontmatterFormat
}

export interface CombineMetadataAndContentOptions {
    title: string
    subtitle?: string
    date?: string
    author?: string
    coverImage?: string
    likeCount?: string
    content: string
    frontmatterFormat?: FrontmatterFormat
}

export function resolveImageUrl(url: string): string

export function cleanLinkedImages(markdown: string): string

export function countImagesInMarkdown(markdown: string): number

export function isPostUrl(url: string): boolean

export function getPublicationUrl(url: string): string

export function getPostSlug(url: string): string

export function extractMainPart(url: string): string

export function getFilenameFromUrl(url: string, filetype?: string): string

export function htmlToMarkdown(htmlContent: string): string

export function markdownToHtml(markdown: string): string

export function combineMetadataAndContent(
    options: CombineMetadataAndContentOptions,
): string

export function extractPostData(
    htmlOrCheerio: string | ((...args: unknown[]) => unknown),
    url?: string,
    options?: ExtractPostDataOptions,
): PostData

export function parseSubstackFeed(
    xml: string,
    publicationUrl: string,
): {
    publicationUrl: string
    publicationTitle?: string
    generator?: string
    items: SubstackFeedItem[]
}

export function verifySubstackFeedXml(
    xml: string,
    publicationUrl: string,
): SubstackVerificationResult

export function verifySubstackPublication(input: {
    url: string
    fetchImpl?: typeof fetch
    headers?: Record<string, string>
    credentials?: RequestCredentials
}): Promise<SubstackVerificationResult>

export function artifactFromHtml(input: {
    html: string
    url: string
    feedItem?: SubstackFeedItem
    frontmatterFormat?: FrontmatterFormat
}): SubstackPostArtifact | null

export function scrapeSubstackArtifacts(
    options: SubstackScraperOptions,
): Promise<SubstackScrapeResult>

export class SubstackArtifactScraper {
    originalUrl: string
    isSinglePost: boolean
    baseSubstackUrl: string
    writerName: string
    frontmatterFormat: FrontmatterFormat
    fetchImpl: typeof fetch
    credentials?: RequestCredentials
    headers: Record<string, string>
    keywords: string[]
    limit: number
    since: string | null
    mode: SubstackScrapeMode

    constructor(options: SubstackScraperOptions)
    fetchText(url: string, init?: RequestInit): Promise<string>
    verifyPublication(): Promise<SubstackVerificationResult>
    fetchFeedItems(): Promise<ReturnType<typeof parseSubstackFeed>>
    fetchUrlsFromSitemap(): Promise<string[]>
    fetchUrlsFromFeed(): Promise<string[]>
    filterUrls(urls: string[]): string[]
    getAllPostUrls(): Promise<string[]>
    getUrlHtml(url: string, maxAttempts?: number): Promise<string | null>
    scrapeArtifacts(number?: number): Promise<SubstackScrapeResult>
}
