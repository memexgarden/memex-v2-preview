import {
    classifyPublicWebContent,
    type FetchedPublicUrlContent,
    type PublicWebDetectionResult,
} from './save-content-entity-shared'

export function resolveVerifiedPublicWebContent(params: {
    requestedUrl: string
    initialFetchedContent?: FetchedPublicUrlContent
}): {
    detection: PublicWebDetectionResult
    fetchedContent?: FetchedPublicUrlContent
} {
    return {
        detection: classifyPublicWebContent({
            pageUrl: params.initialFetchedContent?.url || params.requestedUrl,
            html: params.initialFetchedContent?.html,
            xRobotsTag: params.initialFetchedContent?.xRobotsTag,
            ...(params.initialFetchedContent?.html
                ? {
                      publicFetchUrl:
                          params.initialFetchedContent.url ||
                          params.requestedUrl,
                  }
                : {}),
        }),
        fetchedContent: params.initialFetchedContent,
    }
}
