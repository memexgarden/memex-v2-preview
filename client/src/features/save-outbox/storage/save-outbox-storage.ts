import { Effect } from "effect";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import type {
  EnqueueSaveRequestParams,
  QueuedSaveRequest,
  SaveOutboxStorageInterface,
} from "./types";

const INDEXED_DB_UNAVAILABLE_ERROR = "IndexedDB is unavailable in this runtime";

const attempt = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error) => error });

function annotationIdOf(row: QueuedSaveRequest) {
  if (row.functionName !== "save-content-entity" || !("data" in row.payload))
    return;
  const { data } = row.payload;
  return "type" in data && data.type === "annotation" ? data.id : undefined;
}

export class SaveOutboxStorage implements SaveOutboxStorageInterface {
  private dbName = "save-outbox";
  private storeName = "queued-save-requests";
  private version = 1;
  private db: IDBDatabase | null = null;

  constructor(
    private readonly deps: { getIndexedDB: () => IDBFactory | undefined },
  ) {}

  private isIndexedDBUnavailableError(error: unknown): boolean {
    return (
      error instanceof Error && error.message === INDEXED_DB_UNAVAILABLE_ERROR
    );
  }

  private getDB(): Effect.Effect<IDBDatabase, unknown> {
    return Effect.suspend(() => {
      if (this.db) return Effect.succeed(this.db);

      const indexedDB = this.deps.getIndexedDB();
      if (!indexedDB) {
        return Effect.fail(new Error(INDEXED_DB_UNAVAILABLE_ERROR));
      }

      return attempt(
        () =>
          new Promise<IDBDatabase>((resolve, reject) => {
            const request = indexedDB.open(this.dbName, this.version);

            request.onupgradeneeded = (event) => {
              const db = (event.target as IDBOpenDBRequest).result;
              if (!db.objectStoreNames.contains(this.storeName)) {
                const store = db.createObjectStore(this.storeName, {
                  keyPath: "id",
                });
                store.createIndex("userId", "userId", { unique: false });
                store.createIndex("nextRetryAt", "nextRetryAt", {
                  unique: false,
                });
              }
            };

            request.onsuccess = (event) => {
              const db = (event.target as IDBOpenDBRequest).result;
              this.db = db;
              // The browser can close it, for example when the user clears the
              // site data. The next request then opens a new connection.
              db.onclose = () => {
                if (this.db === db) this.db = null;
              };
              resolve(db);
            };

            request.onerror = () => {
              reject(request.error);
            };
          }),
      );
    });
  }

  /** Runs one transaction. A thrown or aborted transaction is a failure. */
  private transact<A>(
    mode: IDBTransactionMode,
    run: (store: IDBObjectStore) => () => A,
  ): Effect.Effect<A, unknown> {
    return Effect.gen({ self: this }, function* () {
      const db = yield* this.getDB();
      return yield* attempt(
        () =>
          new Promise<A>((resolve, reject) => {
            const transaction = db.transaction(this.storeName, mode);
            const read = run(transaction.objectStore(this.storeName));
            transaction.oncomplete = () => resolve(read());
            transaction.onabort = () =>
              reject(
                transaction.error ??
                  new Error("Save outbox transaction was aborted"),
              );
          }),
      );
    });
  }

  private logFailure(message: string, throwOnError: boolean) {
    return Effect.catch((error: unknown) =>
      throwOnError
        ? Effect.fail(error)
        : Effect.sync(() => {
            if (!this.isIndexedDBUnavailableError(error))
              console.error(message, error);
          }),
    );
  }

  enqueueSaveRequest(
    params: EnqueueSaveRequestParams,
  ): Effect.Effect<QueuedSaveRequest, unknown> {
    return Effect.suspend(() => {
      const { now, ...operation } = params;
      const request: QueuedSaveRequest = {
        ...operation,
        // A reference image is content-addressed. A repeat failure should
        // refresh its bytes, never enqueue a second copy of the same asset.
        id:
          operation.functionName === "upload-image"
            ? JSON.stringify([
                operation.publicOrigin,
                operation.userId,
                operation.functionName,
                operation.payload.id,
              ])
            : generateUUID(),
        createdAt: now,
        updatedAt: now,
      };
      return this.transact("readwrite", (store) => {
        const annotationId = annotationIdOf(request);
        if (annotationId) {
          // Retire the old revision in the same transaction as its replacement.
          const read = store.index("userId").getAll(request.userId);
          read.onsuccess = () => {
            for (const row of read.result as QueuedSaveRequest[]) {
              if (
                (row.publicOrigin == null ||
                  row.publicOrigin === request.publicOrigin) &&
                annotationIdOf(row) === annotationId
              )
                store.delete(row.id);
            }
            store.put(request);
          };
        } else store.put(request);
        return () => request;
      });
    });
  }

  listAnnotationRequests(
    params: Parameters<SaveOutboxStorageInterface["listAnnotationRequests"]>[0],
  ): Effect.Effect<QueuedSaveRequest[], unknown> {
    return Effect.suspend(() => {
      if (!this.deps.getIndexedDB()) return Effect.succeed([]);
      return this.transact("readonly", (store) => {
        const read = store.index("userId").getAll(params.userId);
        return () =>
          (read.result as QueuedSaveRequest[])
            .filter((row) => {
              const annotationId = annotationIdOf(row);
              return (
                (row.publicOrigin == null ||
                  row.publicOrigin === params.publicOrigin) &&
                annotationId !== undefined &&
                (params.annotationId ?? annotationId) === annotationId
              );
            })
            .sort((a, b) => b.createdAt - a.createdAt);
      });
    });
  }

  claimSaveRequests(
    params: Parameters<SaveOutboxStorageInterface["claimSaveRequests"]>[0],
  ): Effect.Effect<QueuedSaveRequest[], unknown> {
    return Effect.suspend(() => {
      if (!this.deps.getIndexedDB()) return Effect.succeed([]);
      // Claim the batch atomically across tabs. A closed tab releases
      // its work automatically at the next retry interval.
      return this.transact("readwrite", (store) => {
        const read = store.index("userId").getAll(params.userId);
        let claimed: QueuedSaveRequest[] = [];
        read.onsuccess = () => {
          claimed = (read.result as QueuedSaveRequest[])
            .filter(
              (row) =>
                (row.publicOrigin == null ||
                  row.publicOrigin === params.publicOrigin) &&
                params.isDue(row),
            )
            .sort((a, b) => a.createdAt - b.createdAt)
            .slice(0, params.limit);
          for (const row of claimed) {
            store.put({
              ...row,
              nextRetryAt: params.leaseUntil,
              // An image upload counts its outages as attempts.
              ...(params.restartsPauses &&
                (row.functionName === "upload-image"
                  ? { attemptCount: 0 }
                  : { outageCount: 0 })),
            });
          }
        };
        return () => claimed;
      });
    });
  }

  getSaveRequest(
    id: string,
  ): Effect.Effect<QueuedSaveRequest | undefined, unknown> {
    return this.transact("readonly", (store) => {
      const read = store.get(id);
      return () => read.result as QueuedSaveRequest | undefined;
    });
  }

  markSaveRequestFailed(
    params: Parameters<SaveOutboxStorageInterface["markSaveRequestFailed"]>[0],
  ): Effect.Effect<void, unknown> {
    return this.transact("readwrite", (store) => {
      const read = store.get(params.id);
      read.onsuccess = () => {
        const existing = read.result as QueuedSaveRequest | undefined;
        if (!existing) return;
        if (existing.functionName === "save-content-entity" && params.payload) {
          existing.payload = params.payload;
        }
        store.put({
          ...existing,
          ...(params.counter && {
            [params.counter]: (existing[params.counter] ?? 0) + 1,
          }),
          updatedAt: params.now,
          nextRetryAt: params.nextRetryAt,
          lastErrorMessage: params.errorMessage,
        } satisfies QueuedSaveRequest);
      };
      return () => undefined;
    }).pipe(
      this.logFailure(
        "Failed to update queued save request:",
        params.throwOnError ?? false,
      ),
    );
  }

  deleteSaveRequest(
    id: string,
    throwOnError = false,
  ): Effect.Effect<void, unknown> {
    return this.transact("readwrite", (store) => {
      store.delete(id);
      return () => undefined;
    }).pipe(
      this.logFailure("Failed to delete queued save request:", throwOnError),
    );
  }

  rewriteContentSaves(
    params: Parameters<SaveOutboxStorageInterface["rewriteContentSaves"]>[0],
  ): Effect.Effect<void, unknown> {
    return Effect.suspend(() => {
      if (!this.deps.getIndexedDB()) return Effect.void;
      return this.transact("readwrite", (store) => {
        const read = store.index("userId").getAll(params.userId);
        read.onsuccess = () => {
          for (const entry of read.result as QueuedSaveRequest[]) {
            if (
              entry.functionName !== "save-content-entity" ||
              (entry.publicOrigin != null &&
                entry.publicOrigin !== params.publicOrigin)
            ) {
              continue;
            }
            const payload = params.rewrite(entry.payload);
            if (payload == null) {
              store.delete(entry.id);
            } else if (payload !== entry.payload) {
              store.put({ ...entry, payload });
            }
          }
        };
        return () => undefined;
      });
    });
  }
}
