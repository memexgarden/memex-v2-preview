import type {
    FetchedPublicUrlContent,
    WebFetchFailedError,
} from './save-content-entity-shared'

import type { PageInteractionsServiceInterface } from '../services'

/**
 * Retrieves the page through Firecrawl after the origin copy failed. Firecrawl
 * is paid, so it runs only when the origin failure allows a provider fallback;
 * otherwise the origin failure is rethrown. A Firecrawl failure is thrown as is.
 */
export async function fetchPublicUrlContentWithFirecrawlFallback({
    url,
    service,
    originError,
    validateContent,
}: {
    url: string
    service: PageInteractionsServiceInterface
    originError: WebFetchFailedError
    validateContent: (
        content: FetchedPublicUrlContent,
    ) => Promise<FetchedPublicUrlContent>
}): Promise<FetchedPublicUrlContent> {
    if (!originError.providerFallbackEligible) {
        throw originError
    }

    const content = await service.fetchFirecrawlWebContent(url)
    return validateContent(content)
}
