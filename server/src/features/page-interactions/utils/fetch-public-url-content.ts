import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import {
    WEB_FETCH_HEADERS,
    WEB_FETCH_TIMEOUT_MS,
    WebFetchFailedError,
    type FetchedPublicUrlContent,
} from './save-content-entity-shared'

import { extractDescriptionFromHtml } from './extract-description-from-html'
import { extractPublishedAtFromHtml } from './extract-published-at-from-html'
import { extractSocialPreviewImageFromHtml } from './extract-social-preview-image-from-html'
import { extractTitleFromHtml } from './extract-title-from-html'
import type { PageInteractionsServiceInterface } from '../services'

export async function fetchPublicUrlContent({
    url,
    service,
    ignoreConfiguredPrivateHosts,
}: {
    url: string
    service: PageInteractionsServiceInterface
    logger: LoggerServiceInterface
    ignoreConfiguredPrivateHosts?: boolean
}): Promise<FetchedPublicUrlContent> {
    try {
        const { response, bytes } = await service.fetchPublicUrlResponse({
            url,
            headers: WEB_FETCH_HEADERS,
            timeoutMs: WEB_FETCH_TIMEOUT_MS,
            ignoreConfiguredPrivateHosts,
        })
        if (!response.ok) {
            throw new WebFetchFailedError(
                `Web fetch failed with status ${response.status}`,
                response.status,
                'origin',
            )
        }
        if (bytes.byteLength === 0) {
            throw new WebFetchFailedError(
                'Web fetch returned an empty response body',
                undefined,
                undefined,
                { reasonCode: 'empty_response' },
            )
        }

        const contentType = response.headers.get('content-type') ?? undefined
        const contentDisposition =
            response.headers.get('content-disposition') ?? undefined
        const xRobotsTag = response.headers.get('x-robots-tag') ?? undefined
        const rawText = new TextDecoder().decode(bytes)
        const looksLikeHtml =
            contentType?.toLowerCase().includes('text/html') ||
            /^\s*<!doctype\s+html/i.test(rawText) ||
            /^\s*<html[\s>]/i.test(rawText)
        if (!looksLikeHtml) {
            return {
                url: response.url?.trim() || url,
                bytes,
                status: response.status,
                contentType,
                contentDisposition,
                xRobotsTag,
            }
        }
        if (!rawText.trim()) {
            throw new WebFetchFailedError(
                'Web fetch returned an empty response body',
                undefined,
                undefined,
                { reasonCode: 'empty_response' },
            )
        }

        const resolvedUrl = response.url?.trim() || url
        return {
            url: resolvedUrl,
            bytes,
            status: response.status,
            contentType,
            contentDisposition,
            xRobotsTag,
            html: rawText,
            title: extractTitleFromHtml(rawText),
            description: extractDescriptionFromHtml(rawText),
            image_url: extractSocialPreviewImageFromHtml(rawText, resolvedUrl),
            published_at: await extractPublishedAtFromHtml(
                rawText,
                resolvedUrl,
            ),
        }
    } catch (error) {
        if (error instanceof WebFetchFailedError) throw error
        throw new WebFetchFailedError(
            `Failed to fetch public webpage: ${error instanceof Error ? error.message : String(error)}`,
            undefined,
            undefined,
            { reasonCode: 'transport_error' },
        )
    }
}

export async function fetchPublicWebPageContent({
    url,
    service,
    logger,
}: {
    url: string
    service: PageInteractionsServiceInterface
    logger: LoggerServiceInterface
}): Promise<{
    html: string
    title?: string
    description?: string
    image_url?: string
    published_at?: number
}> {
    const fetchedContent = await fetchPublicUrlContent({ url, service, logger })
    if (!fetchedContent.html?.trim()) {
        throw new WebFetchFailedError('Fetched URL did not return HTML content')
    }
    return {
        html: fetchedContent.html,
        title: fetchedContent.title,
        description: fetchedContent.description,
        image_url: fetchedContent.image_url,
        published_at: fetchedContent.published_at,
    }
}
