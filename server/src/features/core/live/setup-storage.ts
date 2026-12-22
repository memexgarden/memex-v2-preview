import { QdrantSearchStorage } from "../../search/storage/qdrant-search-storage";
import type { QdrantSearchStorageInterface } from "../../search/storage/types";
import { XSyncStorage } from "../../x-sync/storage/x-sync-storage";
import { createBackendStorage } from "./backend-storage";
import type { BackendStorageModules } from "../types";
import { getEnv } from "../utils/env";

export type BackendStorageDeps = Omit<
  Parameters<typeof createBackendStorage>[0],
  "searchQdrant" | "xSync"
>;

const DEFAULT_QDRANT_COLLECTION = "memex_search_v1";

function createQdrantSearchReader(): QdrantSearchStorageInterface | undefined {
  const endpoint = getEnv("QDRANT_URL").trim();
  if (!endpoint) return undefined;
  const writeApiKey = getEnv("QDRANT_API_KEY").trim();
  return new QdrantSearchStorage({
    endpoint,
    apiKey: writeApiKey || getEnv("QDRANT_READ_API_KEY"),
    collection: getEnv("QDRANT_COLLECTION") || DEFAULT_QDRANT_COLLECTION,
    timeoutMs: 30_000,
  });
}

export function createConfiguredBackendStorage(
  deps: BackendStorageDeps,
): BackendStorageModules {
  return createBackendStorage({
    ...deps,
    xSync: new XSyncStorage({
      db: deps.db,
      encryptionKey: getEnv("X_SYNC_TOKEN_ENCRYPTION_KEY"),
    }),
    // Edge bundles that omit Qdrant Storage must not read its configuration.
    get searchQdrant() {
      return createQdrantSearchReader();
    },
  });
}
