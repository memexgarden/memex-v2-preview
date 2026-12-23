import { Effect } from "effect";
import { abortReadTransaction } from "@/features/core/storage/abort-read-transaction";

const INDEXED_DB_UNAVAILABLE_ERROR = "IndexedDB is unavailable in this runtime";

class IndexedDbUnavailableError extends Error {
  constructor() {
    super(INDEXED_DB_UNAVAILABLE_ERROR);
    this.name = "IndexedDbUnavailableError";
  }
}

interface IndexedDbIndexConfig {
  name: string;
  keyPath: string | string[];
  options?: IDBIndexParameters;
}

export interface IndexedDbStoreConfig {
  name: string;
  keyPath?: string | string[];
  autoIncrement?: boolean;
  indexes?: IndexedDbIndexConfig[];
}

export interface IndexedDbAdapterConfig {
  dbName: string;
  version: number;
  stores: IndexedDbStoreConfig[];
  getIndexedDBFactory: () => IDBFactory | undefined;
}

export interface IndexedDbIndexCursorOptions {
  storeName: string;
  indexName: string;
  query?: IDBValidKey | IDBKeyRange | null;
  direction?: IDBCursorDirection;
  limit?: number;
}

export class IndexedDbAdapter {
  private db: IDBDatabase | null = null;
  private opening: Promise<IDBDatabase> | null = null;

  constructor(private readonly config: IndexedDbAdapterConfig) {}

  private static requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => {
        reject(request.error ?? new Error("IndexedDB request failed"));
      };
    });
  }

  private static transactionDone(transaction: IDBTransaction): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => {
        reject(transaction.error ?? new Error("IndexedDB transaction aborted"));
      };
      transaction.onerror = () => {
        reject(transaction.error ?? new Error("IndexedDB transaction failed"));
      };
    });
  }

  private ensureStore(
    db: IDBDatabase,
    transaction: IDBTransaction,
    storeConfig: IndexedDbStoreConfig,
  ) {
    const store = db.objectStoreNames.contains(storeConfig.name)
      ? null
      : db.createObjectStore(storeConfig.name, {
          keyPath: storeConfig.keyPath,
          autoIncrement: storeConfig.autoIncrement,
        });

    const targetStore = store ?? transaction.objectStore(storeConfig.name);

    for (const indexConfig of storeConfig.indexes ?? []) {
      if (targetStore.indexNames.contains(indexConfig.name)) {
        continue;
      }
      targetStore.createIndex(
        indexConfig.name,
        indexConfig.keyPath,
        indexConfig.options,
      );
    }
  }

  async open(): Promise<IDBDatabase> {
    if (this.db) {
      return this.db;
    }

    if (this.opening) {
      return this.opening;
    }

    const indexedDB = this.config.getIndexedDBFactory();
    if (!indexedDB) {
      throw new IndexedDbUnavailableError();
    }

    this.opening = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(this.config.dbName, this.config.version);

      request.onupgradeneeded = () => {
        const db = request.result;
        const transaction = request.transaction;
        if (!transaction) {
          reject(new Error("IndexedDB upgrade transaction missing"));
          return;
        }
        for (const storeConfig of this.config.stores) {
          this.ensureStore(db, transaction, storeConfig);
        }
      };

      request.onsuccess = () => {
        this.db = request.result;
        this.db.onversionchange = () => {
          this.close();
        };
        resolve(this.db);
      };

      request.onerror = () => {
        reject(request.error ?? new Error("Failed to open IndexedDB"));
      };
    }).finally(() => {
      this.opening = null;
    });
    return this.opening;
  }

  close(): void {
    this.db?.close();
    this.db = null;
  }

  isUnavailableError(error: unknown): boolean {
    return (
      error instanceof IndexedDbUnavailableError ||
      (error instanceof Error && error.message === INDEXED_DB_UNAVAILABLE_ERROR)
    );
  }

  private readStore<T>(
    storeName: string,
    read: (store: IDBObjectStore, signal: AbortSignal) => PromiseLike<T>,
  ): Effect.Effect<T, unknown> {
    return Effect.gen({ self: this }, function* () {
      // Opening a connection can be shared with another read or a write.
      const db = yield* Effect.tryPromise({
        try: () => this.open(),
        catch: (error) => error,
      });
      return yield* Effect.tryPromise({
        try: (signal) => {
          const transaction = db.transaction(storeName, "readonly");
          abortReadTransaction(transaction, signal);
          return read(transaction.objectStore(storeName), signal);
        },
        catch: (error) => error,
      });
    });
  }

  get<T>(
    storeName: string,
    key: IDBValidKey,
  ): Effect.Effect<T | null, unknown> {
    return this.readStore(storeName, (store) =>
      IndexedDbAdapter.requestToPromise<T | undefined>(store.get(key)),
    ).pipe(Effect.map((value) => value ?? null));
  }

  getAll<T>(storeName: string): Effect.Effect<T[], unknown> {
    return this.readStore(storeName, (store) =>
      IndexedDbAdapter.requestToPromise<T[]>(store.getAll()),
    );
  }

  async put<T>(
    storeName: string,
    value: T,
    key?: IDBValidKey,
  ): Promise<IDBValidKey> {
    const db = await this.open();
    const transaction = db.transaction(storeName, "readwrite");
    const request = transaction.objectStore(storeName).put(value, key);
    const [result] = await Promise.all([
      IndexedDbAdapter.requestToPromise<IDBValidKey>(request),
      IndexedDbAdapter.transactionDone(transaction),
    ]);
    return result;
  }

  async putMany<T>(storeName: string, values: T[]): Promise<void> {
    if (values.length === 0) {
      return;
    }

    const db = await this.open();
    const transaction = db.transaction(storeName, "readwrite");
    const store = transaction.objectStore(storeName);
    const done = IndexedDbAdapter.transactionDone(transaction);
    for (const value of values) {
      store.put(value);
    }
    await done;
  }

  async delete(storeName: string, key: IDBValidKey): Promise<void> {
    const db = await this.open();
    const transaction = db.transaction(storeName, "readwrite");
    transaction.objectStore(storeName).delete(key);
    await IndexedDbAdapter.transactionDone(transaction);
  }

  async clear(storeName: string): Promise<void> {
    const db = await this.open();
    const transaction = db.transaction(storeName, "readwrite");
    transaction.objectStore(storeName).clear();
    await IndexedDbAdapter.transactionDone(transaction);
  }

  count(storeName: string): Effect.Effect<number, unknown> {
    return this.readStore(storeName, (store) =>
      IndexedDbAdapter.requestToPromise(store.count()),
    );
  }

  getAllFromIndex<T>(
    options: IndexedDbIndexCursorOptions,
  ): Effect.Effect<T[], unknown> {
    return this.readStore(options.storeName, (store, signal) => {
      const index = store.index(options.indexName);
      const request = index.openCursor(
        options.query ?? null,
        options.direction,
      );
      const results: T[] = [];
      return new Promise<T[]>((resolve, reject) => {
        request.onsuccess = () => {
          if (signal.aborted) return;
          const cursor = request.result;
          if (!cursor || results.length >= (options.limit ?? Infinity)) {
            resolve(results);
            return;
          }
          results.push(cursor.value as T);
          cursor.continue();
        };
        request.onerror = () => {
          reject(request.error ?? new Error("IndexedDB cursor failed"));
        };
        store.transaction.onabort = () => {
          reject(
            store.transaction.error ??
              new Error("IndexedDB transaction aborted"),
          );
        };
      });
    });
  }

  getFirstFromIndex<T>(
    options: Omit<IndexedDbIndexCursorOptions, "limit">,
  ): Effect.Effect<T | null, unknown> {
    return this.getAllFromIndex<T>({ ...options, limit: 1 }).pipe(
      Effect.map((results) => results[0] ?? null),
    );
  }
}
