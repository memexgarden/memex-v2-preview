import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import { IndexedDbAdapter } from "@/features/core/utils/indexed-db-adapter";
import type {
  CachedContentViewerFile,
  ContentViewerFilesStorageInterface,
} from "./types";

const STORE_NAME = "files";

function normalizeCachedBytes(bytes: Uint8Array | ArrayBuffer): Uint8Array {
  return bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
}

function getIndexedDBFactory(): IDBFactory | undefined {
  if (typeof globalThis.indexedDB !== "undefined") {
    return globalThis.indexedDB;
  }

  try {
    return (globalThis as { self?: { indexedDB?: IDBFactory } }).self
      ?.indexedDB;
  } catch {
    return undefined;
  }
}

export class ContentViewerFilesStorage implements ContentViewerFilesStorageInterface {
  private readonly db = new IndexedDbAdapter({
    dbName: "content-viewer-file-cache",
    version: 1,
    getIndexedDBFactory,
    stores: [
      {
        name: STORE_NAME,
        keyPath: "cacheKey",
        indexes: [{ name: "lastAccessed", keyPath: "lastAccessed" }],
      },
    ],
  });

  constructor(private readonly deps: { logger: LoggerServiceInterface }) {}

  /** The viewer also works without its cache, so a failure is only logged. */
  private logFailure(message: string, error: unknown): void {
    if (!this.db.isUnavailableError(error)) {
      this.deps.logger.error(message, { error });
    }
  }

  getFile(cacheKeys: string[]): Promise<CachedContentViewerFile | null> {
    return runBoundaryEffect(
      Effect.gen({ self: this }, function* () {
        for (const cacheKey of cacheKeys) {
          const file = yield* this.touchFile(cacheKey);
          if (file) return file;
        }
        return null;
      }).pipe(
        Effect.catch((error) =>
          Effect.sync(() => {
            this.logFailure("Error getting cached content file", error);
            return null;
          }),
        ),
      ),
    );
  }

  /** Reads a file and updates its access time in one transaction. */
  private touchFile(
    cacheKey: string,
  ): Effect.Effect<CachedContentViewerFile | null, unknown> {
    return Effect.gen({ self: this }, function* () {
      const db = yield* Effect.tryPromise({
        try: () => this.db.open(),
        catch: (error) => error,
      });
      return yield* Effect.tryPromise({
        try: () =>
          new Promise<CachedContentViewerFile | null>((resolve, reject) => {
            const transaction = db.transaction(STORE_NAME, "readwrite");
            const store = transaction.objectStore(STORE_NAME);
            const request = store.get(cacheKey);
            let file: CachedContentViewerFile | null = null;
            request.onsuccess = () => {
              const cached = request.result as
                CachedContentViewerFile | undefined;
              if (!cached) return;
              file = {
                ...cached,
                bytes: normalizeCachedBytes(cached.bytes),
                lastAccessed: Date.now(),
              };
              store.put(file);
            };
            transaction.oncomplete = () => resolve(file);
            transaction.onabort = () => reject(transaction.error);
          }),
        catch: (error) => error,
      });
    });
  }

  async saveFile(file: CachedContentViewerFile): Promise<void> {
    try {
      await this.db.put(STORE_NAME, {
        ...file,
        bytes: normalizeCachedBytes(file.bytes),
      });
    } catch (error) {
      this.logFailure("Failed to cache content file", error);
    }
  }
}
