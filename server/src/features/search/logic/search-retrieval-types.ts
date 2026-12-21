import type { SearchRetrievalExecutor } from '@app/common/features/page-interactions/types'
import type { QdrantContentScope, QdrantScopeMode } from './qdrant-scope'
import type { SearchRetrievalConfiguration } from './retrieval-backend'

export interface SearchRetrievalTiming {
    backend: 'postgres' | 'qdrant'
    scopeMode?: QdrantScopeMode
    scopeMs: number
    candidateMs: number
    compositionMs: number
    compositionTransport?: 'direct-pg' | 'postgrest'
    poolAcquireMs?: number
    transactionSetupMs?: number
    queryRoundTripMs?: number
    commitMs?: number
    totalMs: number
    candidateLimit: number
    moreCandidates?: boolean
    lexicalCandidates: number
    vectorCandidates: number
    results: number
}

export interface SearchRetrievalContext {
    apiUrl: string
    apiKey: string
    authorizationHeader: string
}

export interface PreResolvedQdrantSearchScope {
    scopeKey: string
    resolve: () => Promise<QdrantContentScope>
}

export type SearchRetrievalInput = {
    params: Parameters<SearchRetrievalExecutor>[0]
    context: SearchRetrievalContext
    configuration: SearchRetrievalConfiguration
    onTiming?: (timing: SearchRetrievalTiming) => void
    preResolvedScope?: PreResolvedQdrantSearchScope
    signal?: AbortSignal
}
