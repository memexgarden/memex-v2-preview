import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import { ObjectStorageService } from "@app/common/features/object-storage/services/object-storage-service";
import type { ObjectStorageAccess } from "../../object-storage/types";
import { resolveApiRouting } from "../utils/api-routing";
import { getEnv, requireEnv } from "../utils/env";

type ObjectStorageOptions = ConstructorParameters<
  typeof ObjectStorageService
>[0];

type RoutedObjectStorageOptions = {
  logger: LoggerServiceInterface;
  fetch?: typeof globalThis.fetch;
  key?: string;
};

// Memex object storage for backend code: requests leave through the same
// routing as the backend's API client, which sends them to the storage gateway.
function resolveObjectStorageOptions({
  logger,
  fetch: fetchImpl = globalThis.fetch,
  key = requireEnv("MEMEX_STORAGE_KEY"),
}: RoutedObjectStorageOptions): ObjectStorageOptions {
  const routing = resolveApiRouting(getEnv);
  return {
    fetch: routing.clientFetch(fetchImpl, logger),
    publicOrigin: routing.publicUrl,
    serviceKey: key,
  };
}

export function createObjectStorageService(
  options: RoutedObjectStorageOptions,
): ObjectStorageService {
  return new ObjectStorageService(resolveObjectStorageOptions(options));
}

export function openObjectStorage(
  options: ObjectStorageOptions,
): ObjectStorageAccess {
  return {
    objectStorage: new ObjectStorageService(options),
    openObjectReads: (signal) =>
      new ObjectStorageService({
        ...options,
        fetch: async (input, init) => {
          const response = await options.fetch(input, { ...init, signal });
          // A transport can ignore the abort. Do not read its late body.
          signal.throwIfAborted();
          return response;
        },
      }),
  };
}

export function createObjectStorageAccess(
  options: RoutedObjectStorageOptions,
): ObjectStorageAccess {
  return openObjectStorage(resolveObjectStorageOptions(options));
}
