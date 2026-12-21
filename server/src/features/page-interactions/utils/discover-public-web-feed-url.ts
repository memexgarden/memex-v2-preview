import {
    buildPublicWebFeedCandidateUrls,
    isRssOrAtomFeedXml,
} from './save-content-entity-shared'

import { fetchFeedCandidateXml } from './fetch-feed-candidate-xml'
import type { PageInteractionsServiceInterface } from '../services'

export async function discoverPublicWebFeedUrl(
    pageUrl: string,
    service: PageInteractionsServiceInterface,
): Promise<string | null> {
    for (const candidateUrl of buildPublicWebFeedCandidateUrls(pageUrl)) {
        const xml = await fetchFeedCandidateXml(candidateUrl, service)
        if (xml && isRssOrAtomFeedXml(xml)) {
            return candidateUrl
        }
    }

    return null
}
