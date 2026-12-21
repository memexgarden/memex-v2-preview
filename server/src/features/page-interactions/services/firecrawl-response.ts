import { isWikipediaArticleUrl } from '@app/common/features/page-interactions/utils/extract-publish-date-from-document'
import { normalizePublishedAt } from '@app/common/features/page-interactions/utils/normalize-published-at'
import { WebFetchFailedError, type FetchedPublicUrlContent } from '../types'
import { cleanHtmlForSave } from '../utils/clean-html-for-save'
import { extractDescriptionFromHtml } from '../utils/extract-description-from-html'
import { extractFaviconFromHtml } from '../utils/extract-favicon-from-html'
import { extractPublishedAtFromHtml } from '../utils/extract-published-at-from-html'
import { extractSocialPreviewImageFromHtml } from '../utils/extract-social-preview-image-from-html'
import { extractTitleFromHtml } from '../utils/extract-title-from-html'
import { resolveFirstHtmlUrl } from '../utils/resolve-first-html-url'

type FirecrawlScrapeResponse = {
    success?: boolean
    data?: {
        rawHtml?: unknown
        html?: unknown
        metadata?: {
            statusCode?: unknown
            sourceURL?: unknown
            url?: unknown
            title?: unknown
            description?: unknown
            ogImage?: unknown
            image?: unknown
            favicon?: unknown
            faviconUrl?: unknown
            publishedTime?: unknown
            publishedDate?: unknown
        }
    }
    error?: unknown
    message?: unknown
}

export async function parseFirecrawlResponse(
    response: Response,
    url: string,
): Promise<FetchedPublicUrlContent> {
    const parsed = (await response.json()) as FirecrawlScrapeResponse
    const rawHtml =
        typeof parsed.data?.rawHtml === 'string'
            ? parsed.data.rawHtml
            : typeof parsed.data?.html === 'string'
              ? parsed.data.html
              : ''

    if (!rawHtml.trim()) {
        const errorMessage =
            typeof parsed.error === 'string'
                ? parsed.error
                : typeof parsed.message === 'string'
                  ? parsed.message
                  : 'Firecrawl scrape did not return rawHtml'
        throw new WebFetchFailedError(errorMessage, undefined, 'provider', {
            reasonCode: 'provider_failed',
        })
    }

    const metadata = parsed.data?.metadata
    const status =
        typeof metadata?.statusCode === 'number'
            ? metadata.statusCode
            : undefined
    if (parsed.success === false || (status !== undefined && status >= 400)) {
        throw new WebFetchFailedError(
            'Firecrawl did not retrieve a successful page response',
            status,
            'origin',
        )
    }
    const resolvedUrl =
        typeof metadata?.sourceURL === 'string'
            ? metadata.sourceURL
            : typeof metadata?.url === 'string'
              ? metadata.url
              : url
    const title =
        typeof metadata?.title === 'string'
            ? metadata.title
            : extractTitleFromHtml(rawHtml)
    const description =
        typeof metadata?.description === 'string'
            ? metadata.description
            : extractDescriptionFromHtml(rawHtml)
    const imageUrl =
        resolveFirstHtmlUrl(resolvedUrl, metadata?.ogImage, metadata?.image) ??
        extractSocialPreviewImageFromHtml(rawHtml, resolvedUrl)
    const faviconUrl =
        resolveFirstHtmlUrl(
            resolvedUrl,
            metadata?.faviconUrl,
            metadata?.favicon,
        ) ?? extractFaviconFromHtml(rawHtml, resolvedUrl)
    const extractedPublishedAt = await extractPublishedAtFromHtml(
        rawHtml,
        resolvedUrl,
    )
    const publishedAt = isWikipediaArticleUrl(resolvedUrl)
        ? extractedPublishedAt
        : (normalizePublishedAt(
              typeof metadata?.publishedTime === 'string'
                  ? metadata.publishedTime
                  : typeof metadata?.publishedDate === 'string'
                    ? metadata.publishedDate
                    : undefined,
          ) ?? extractedPublishedAt)

    const cleanedHtml = await cleanHtmlForSave(rawHtml)

    return {
        url: resolvedUrl,
        bytes: new TextEncoder().encode(cleanedHtml),
        status,
        contentType: 'text/html',
        html: cleanedHtml,
        title,
        description,
        image_url: imageUrl,
        favicon_url: faviconUrl,
        published_at: publishedAt,
    }
}
