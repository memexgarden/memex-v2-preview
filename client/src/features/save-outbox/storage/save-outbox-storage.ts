import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import type {
  EnqueueSaveRequestParams,
  QueuedSaveRequest,
  SaveOutboxStorageInterface,
} from "./types";

const INDEXED_DB_UNAVAILABLE_ERROR = "IndexedDB is unavailable in this runtime";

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

  private async getDB(): Promise<IDBDatabase> {
    if (this.db) {
      return this.db;
    }

    const indexedDB = this.deps.getIndexedDB();
    if (!indexedDB) {
      throw new Error(INDEXED_DB_UNAVAILABLE_ERROR);
    }

    return new Promise((resolve, reject) => {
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
        this.db = (event.target as IDBOpenDBRequest).result;
        resolve(this.db);
      };

      request.onerror = () => {
        reject(request.error);
      };
    });
  }

  async enqueueSaveRequest(
    params: EnqueueSaveRequestParams,
  ): Promise<QueuedSaveRequest> {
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

    const db = await this.getDB();
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(this.storeName, "readwrite");
      const store = transaction.objectStore(this.storeName);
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

      transaction.oncomplete = () => {
        resolve();
      };

      transaction.onabort = () => {
        reject(
          transaction.error ?? new Error("Save outbox transaction was aborted"),
        );
      };
    });

    return request;
  }

  listAnnotationRequests(
    params: Parameters<SaveOutboxStorageInterface["listAnnotationRequests"]>[0],
  ): Promise<QueuedSaveRequest[]> {
    if (!this.deps.getIndexedDB()) return Promise.resolve([]);
    return this.getDB().then(
      (db) =>
        new Promise<QueuedSaveRequest[]>((resolve, reject) => {
          const transaction = db.transaction(this.storeName, "readonly");
          const read = transaction
            .objectStore(this.storeName)
            .index("userId")
            .getAll(params.userId);
          transaction.onabort = () => reject(transaction.error);
          transaction.oncomplete = () =>
            resolve(
              (read.result as QueuedSaveRequest[])
                .filter(
                  (row) =>
                    (row.publicOrigin == null ||
                      row.publicOrigin === params.publicOrigin) &&
                    annotationIdOf(row) === params.annotationId,
                )
                .sort((a, b) => b.createdAt - a.createdAt),
            );
        }),
    );
  }

  async listDueSaveRequests(
    params: Parameters<SaveOutboxStorageInterface["listDueSaveRequests"]>[0],
  ): Promise<QueuedSaveRequest[]> {
    try {
      const db = await this.getDB();
      return await new Promise<QueuedSaveRequest[]>((resolve, reject) => {
        // Claim the batch atomically across tabs. A closed tab releases
        // its work automatically at the next retry interval.
        const transaction = db.transaction(this.storeName, "readwrite");
        const store = transaction.objectStore(this.storeName);
        const request = store.index("userId").getAll(params.userId);
        let due: QueuedSaveRequest[] = [];
        request.onsuccess = () => {
          const requests: QueuedSaveRequest[] = request.result;
          due = requests
            .filter(
              (entry) =>
                (entry.publicOrigin == null ||
                  entry.publicOrigin === params.publicOrigin) &&
                entry.nextRetryAt <= params.now,
            )
            .sort((a, b) => a.createdAt - b.createdAt)
            .slice(0, params.limit);
          for (const entry of due) {
            store.put({ ...entry, nextRetryAt: params.leaseUntil });
          }
        };
        transaction.oncomplete = () => resolve(due);
        transaction.onabort = () => reject(transaction.error);
      });
    } catch (error) {
      if (this.isIndexedDBUnavailableError(error)) return [];
      throw error;
    }
  }

  async markSaveRequestFailed(
    params: Parameters<SaveOutboxStorageInterface["markSaveRequestFailed"]>[0],
  ): Promise<void> {
    try {
      const db = await this.getDB();
      await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction(this.storeName, "readwrite");
        const store = transaction.objectStore(this.storeName);
        const getRequest = store.get(params.id);

        getRequest.onsuccess = () => {
          const existing = getRequest.result as QueuedSaveRequest | undefined;
          if (!existing) {
            resolve();
            return;
          }

          if (
            existing.functionName === "save-content-entity" &&
            params.payload
          ) {
            existing.payload = params.payload;
          }
          store.put({
            ...existing,
            attemptCount: existing.attemptCount + 1,
            updatedAt: params.now,
            nextRetryAt: params.nextRetryAt,
            lastErrorMessage: params.errorMessage,
          } satisfies QueuedSaveRequest);
        };

        transaction.oncomplete = () => {
          resolve();
        };

        transaction.onabort = transaction.onerror = () => {
          reject(transaction.error);
        };
      });
    } catch (error) {
      if (params.throwOnError) throw error;
      if (!this.isIndexedDBUnavailableError(error)) {
        console.error("Failed to update queued save request:", error);
      }
    }
  }

  async deleteSaveRequest(id: string, throwOnError = false): Promise<void> {
    try {
      const db = await this.getDB();
      await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction(this.storeName, "readwrite");
        const store = transaction.objectStore(this.storeName);
        store.delete(id);

        transaction.oncomplete = () => {
          resolve();
        };

        transaction.onabort = transaction.onerror = () => {
          reject(transaction.error);
        };
      });
    } catch (error) {
      if (throwOnError) throw error;
      if (!this.isIndexedDBUnavailableError(error)) {
        console.error("Failed to delete queued save request:", error);
      }
    }
  }
}
