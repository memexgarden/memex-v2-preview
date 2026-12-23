import { ObjectStorageService } from "@app/common/features/object-storage/services/object-storage-service";
import type { BackendObjectStorageServiceInterface } from "../../object-storage/types";
import { createInterruptibleObjectReads } from "../../object-storage/utils/interruptible-object-reads";
import { resolveApiRouting } from "../utils/api-routing";
import { getEnv, requireEnv } from "../utils/env";

export function createBackendObjectStorage(
  options: ConstructorParameters<typeof ObjectStorageService>[0],
): BackendObjectStorageServiceInterface {
  return Object.assign(
    new ObjectStorageService(options),
    createInterruptibleObjectReads({
      fetch: options.fetch,
      openStorage: (fetch) => new ObjectStorageService({ ...options, fetch }),
    }),
  );
}

// Memex object storage for backend code: requests leave through the same
// routing as the backend's API client, which sends them to the storage gateway.
export function createObjectStorageService(
  fetchImpl: typeof globalThis.fetch = globalThis.fetch,
  key = requireEnv("MEMEX_STORAGE_KEY"),
): BackendObjectStorageServiceInterface {
  const routing = resolveApiRouting(getEnv);
  return createBackendObjectStorage({
    fetch: routing.clientFetch(fetchImpl),
    publicOrigin: routing.publicUrl,
    serviceKey: key,
  });
}
