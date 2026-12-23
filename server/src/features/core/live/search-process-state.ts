import { getEnv } from "~/features/core/utils/env";
import {
  IDLE_SLEEP_MINUTES_ENV,
  parseIdleSleepMinutes,
} from "@app/common/features/core/utils/runtime-idle-sleep";
import { LibraryInvalidationListener } from "~/features/search/utils/library-invalidation-listener";
import type { LibraryInvalidationListenerInterface } from "../../search/utils/types";
import { PostgresLibraryInvalidationService } from "~/features/search/services/postgres-library-invalidation-service";
import { SearchL1Cache } from "~/features/search/utils/search-l1-cache";
import type { SearchL1CacheInterface } from "../../search/utils/types";
import { SearchSessionStore } from "~/features/search/utils/search-session-store";
import type { SearchSessionStoreInterface } from "../../search/utils/types";
import { memoizeSyncFactory } from "~/features/core/utils/lazy";
import type { FunctionHandlerDeps } from "../handlers/types";

// Bundles in the same process share one cache and one invalidation subscriber.
const libraryInvalidationSlot = Symbol.for("memex.libraryInvalidationListener");

const processGlobal = globalThis as typeof globalThis & {
  [libraryInvalidationSlot]?: LibraryInvalidationListenerInterface;
};

function createLibraryInvalidationListener({
  sentry,
  search,
}: {
  sentry: FunctionHandlerDeps["services"]["backendSentry"];
  search: FunctionHandlerDeps["storage"]["search"];
}): LibraryInvalidationListenerInterface {
  const url = getEnv("MEMEX_DIRECT_DATABASE_URL");
  return new LibraryInvalidationListener({
    sentry,
    search,
    idleSleepEnabled:
      parseIdleSleepMinutes(getEnv(IDLE_SLEEP_MINUTES_ENV)) != null,
    service: url
      ? new PostgresLibraryInvalidationService({ connectionString: url })
      : null,
  });
}

export function getSharedLibraryInvalidationListener(
  input: Parameters<typeof createLibraryInvalidationListener>[0],
): LibraryInvalidationListenerInterface {
  return (processGlobal[libraryInvalidationSlot] ??=
    createLibraryInvalidationListener(input));
}

const searchSessionStoreSlot = Symbol.for("memex.searchSessionStore");

const shared = globalThis as typeof globalThis & {
  [searchSessionStoreSlot]?: SearchSessionStoreInterface;
};

function readSearchSessionMaxBytes(): number {
  const mb = Number(getEnv("SEARCH_SESSION_CACHE_MAX_MB") || 512);
  const bytes = mb * 1024 * 1024;
  if (!Number.isFinite(bytes) || mb <= 0)
    throw new Error("SEARCH_SESSION_CACHE_MAX_MB must be a positive number");
  return bytes;
}

export function getSharedSearchSessionStore(): SearchSessionStoreInterface {
  return (shared[searchSessionStoreSlot] ??= new SearchSessionStore(
    readSearchSessionMaxBytes(),
  ));
}

function positiveIntegerSetting(name: string, defaultValue: number): number {
  const value = getEnv(name);
  if (!value) return defaultValue;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }
  return parsed;
}

const searchCacheSlot = Symbol.for("memex.searchL1Cache");

const sharedSearchCache = globalThis as typeof globalThis & {
  [searchCacheSlot]?: SearchL1CacheInterface;
};

export function getSharedSearchL1Cache(): SearchL1CacheInterface {
  return (sharedSearchCache[searchCacheSlot] ??= new SearchL1Cache({
    ttl: positiveIntegerSetting("MEMEX_SEARCH_L1_TTL_MS", 24 * 60 * 60 * 1000),
    embeddingMaxEntries: positiveIntegerSetting(
      "MEMEX_SEARCH_L1_EMBEDDING_MAX_ENTRIES",
      5000,
    ),
    rewriteMaxEntries: positiveIntegerSetting(
      "MEMEX_SEARCH_L1_REWRITE_MAX_ENTRIES",
      5000,
    ),
  }));
}

export const getSearchRuntimeConfig = memoizeSyncFactory(() => ({
  directQdrantUserScopeEnabled:
    getEnv("QDRANT_DIRECT_USER_SCOPE_ENABLED").trim() === "true",
  logResponseTiming:
    getEnv("NODE_ENV") !== "test" || getEnv("SEARCH_TIMING_LOGS") === "true",
}));
