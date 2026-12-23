import { BackendObjectStorageService } from "../services/backend-object-storage-service";
import { resolveApiRouting } from "../utils/api-routing";
import { getEnv, requireEnv } from "../utils/env";

// Memex object storage for backend code: requests leave through the same
// routing as the backend's API client, which sends them to the storage gateway.
export function createObjectStorageService(
  fetchImpl: typeof globalThis.fetch = globalThis.fetch,
  key = requireEnv("MEMEX_STORAGE_KEY"),
): BackendObjectStorageService {
  const routing = resolveApiRouting(getEnv);
  return new BackendObjectStorageService({
    fetch: routing.clientFetch(fetchImpl),
    publicOrigin: routing.publicUrl,
    serviceKey: key,
  });
}
