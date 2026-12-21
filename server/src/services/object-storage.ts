import { ObjectStorageService } from '@app/common/features/object-storage/service'
import { resolveApiRouting } from '../features/self-hosting/api-routing'
import { getEnv, requireEnv } from '../utils/env'

export type { ObjectStorageServiceInterface } from '@app/common/features/object-storage/service'

// Memex object storage for backend code: requests leave through the same
// routing as the backend's API client, which sends them to the storage gateway.
export function createObjectStorageService(
    fetchImpl: typeof globalThis.fetch = globalThis.fetch,
    key = requireEnv('MEMEX_STORAGE_KEY'),
): ObjectStorageService {
    const routing = resolveApiRouting(getEnv)
    return new ObjectStorageService({
        fetch: routing.clientFetch(fetchImpl),
        publicOrigin: routing.publicUrl,
        serviceKey: key,
    })
}
