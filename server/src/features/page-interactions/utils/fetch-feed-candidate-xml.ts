import type { PageInteractionsServiceInterface } from '../services'

export async function fetchFeedCandidateXml(
    feedUrl: string,
    service: PageInteractionsServiceInterface,
): Promise<string | null> {
    const headResponse = await service
        .fetchFeedCandidateResponse(feedUrl, 'HEAD')
        .catch(() => null)
    if (
        headResponse &&
        !headResponse.ok &&
        headResponse.status !== 403 &&
        headResponse.status !== 405
    ) {
        return null
    }

    const response = await service
        .fetchFeedCandidateResponse(feedUrl, 'GET')
        .catch(() => null)
    return response?.ok ? response.text() : null
}
