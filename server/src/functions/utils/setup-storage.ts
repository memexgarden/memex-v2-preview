import { QdrantSearchStorage } from '../../features/search/storage/qdrant-search-storage'
import { XSyncStorage } from '../../features/x-sync/storage'
import { createBackendStorage } from '../../storage/backend-storage'
import type { BackendStorageModules } from '../../storage/types'
import { getEnv } from '../../utils/env'

export type BackendStorageDeps = Omit<
    Parameters<typeof createBackendStorage>[0],
    'searchQdrant' | 'xSync'
>

const DEFAULT_QDRANT_COLLECTION = 'memex_search_v1'

function createQdrantSearchReader(): QdrantSearchStorage | undefined {
    const endpoint = getEnv('QDRANT_URL').trim()
    if (!endpoint) return undefined
    const writeApiKey = getEnv('QDRANT_API_KEY').trim()
    return new QdrantSearchStorage({
        endpoint,
        apiKey: writeApiKey || getEnv('QDRANT_READ_API_KEY'),
        collection: getEnv('QDRANT_COLLECTION') || DEFAULT_QDRANT_COLLECTION,
        timeoutMs: 30_000,
    })
}

export function createConfiguredBackendStorage(
    deps: BackendStorageDeps,
): BackendStorageModules {
    return createBackendStorage({
        ...deps,
        xSync: new XSyncStorage(deps.db, getEnv('X_SYNC_TOKEN_ENCRYPTION_KEY')),
        // Edge bundles that omit Qdrant Storage must not read its configuration.
        get searchQdrant() {
            return createQdrantSearchReader()
        },
    })
}
