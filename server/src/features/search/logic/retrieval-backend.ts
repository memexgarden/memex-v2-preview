export type SearchRetrievalBackend = 'qdrant'

export interface SearchRetrievalConfiguration {
    collection?: string
}

/** Text and semantic retrieval use Qdrant for every account. */
export function resolveSearchRetrievalBackend(
    _userId: string,
    _configuration: SearchRetrievalConfiguration,
): SearchRetrievalBackend {
    return 'qdrant'
}

export function searchRetrievalIdentity(
    _userId: string,
    configuration: SearchRetrievalConfiguration,
): string {
    return `qdrant:${configuration.collection?.trim() || 'memex_search_v1'}`
}
