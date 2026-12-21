export const INDEXED_DB_UNAVAILABLE_ERROR =
    'IndexedDB is unavailable in this runtime'

export class IndexedDbUnavailableError extends Error {
    constructor() {
        super(INDEXED_DB_UNAVAILABLE_ERROR)
        this.name = 'IndexedDbUnavailableError'
    }
}

export interface IndexedDbIndexConfig {
    name: string
    keyPath: string | string[]
    options?: IDBIndexParameters
}

export interface IndexedDbStoreConfig {
    name: string
    keyPath?: string | string[]
    autoIncrement?: boolean
    indexes?: IndexedDbIndexConfig[]
}

export interface IndexedDbAdapterConfig {
    dbName: string
    version: number
    stores: IndexedDbStoreConfig[]
    getIndexedDBFactory: () => IDBFactory | undefined
}

export interface IndexedDbIndexCursorOptions {
    storeName: string
    indexName: string
    query?: IDBValidKey | IDBKeyRange | null
    direction?: IDBCursorDirection
    limit?: number
}

export class IndexedDbAdapter {
    private db: IDBDatabase | null = null
    private opening: Promise<IDBDatabase> | null = null

    constructor(private readonly config: IndexedDbAdapterConfig) {}

    private static requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
        return new Promise<T>((resolve, reject) => {
            request.onsuccess = () => resolve(request.result)
            request.onerror = () => {
                reject(request.error ?? new Error('IndexedDB request failed'))
            }
        })
    }

    private static transactionDone(transaction: IDBTransaction): Promise<void> {
        return new Promise<void>((resolve, reject) => {
            transaction.oncomplete = () => resolve()
            transaction.onabort = () => {
                reject(
                    transaction.error ??
                        new Error('IndexedDB transaction aborted'),
                )
            }
            transaction.onerror = () => {
                reject(
                    transaction.error ??
                        new Error('IndexedDB transaction failed'),
                )
            }
        })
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
              })

        const targetStore = store ?? transaction.objectStore(storeConfig.name)

        for (const indexConfig of storeConfig.indexes ?? []) {
            if (targetStore.indexNames.contains(indexConfig.name)) {
                continue
            }
            targetStore.createIndex(
                indexConfig.name,
                indexConfig.keyPath,
                indexConfig.options,
            )
        }
    }

    async open(): Promise<IDBDatabase> {
        if (this.db) {
            return this.db
        }

        if (this.opening) {
            return this.opening
        }

        const indexedDB = this.config.getIndexedDBFactory()
        if (!indexedDB) {
            throw new IndexedDbUnavailableError()
        }

        this.opening = new Promise<IDBDatabase>((resolve, reject) => {
            const request = indexedDB.open(
                this.config.dbName,
                this.config.version,
            )

            request.onupgradeneeded = () => {
                const db = request.result
                const transaction = request.transaction
                if (!transaction) {
                    reject(new Error('IndexedDB upgrade transaction missing'))
                    return
                }
                for (const storeConfig of this.config.stores) {
                    this.ensureStore(db, transaction, storeConfig)
                }
            }

            request.onsuccess = () => {
                this.db = request.result
                this.db.onversionchange = () => {
                    this.close()
                }
                resolve(this.db)
            }

            request.onerror = () => {
                reject(request.error ?? new Error('Failed to open IndexedDB'))
            }
        }).finally(() => {
            this.opening = null
        })
        return this.opening
    }

    close(): void {
        this.db?.close()
        this.db = null
    }

    isUnavailableError(error: unknown): boolean {
        return (
            error instanceof IndexedDbUnavailableError ||
            (error instanceof Error &&
                error.message === INDEXED_DB_UNAVAILABLE_ERROR)
        )
    }

    async get<T>(storeName: string, key: IDBValidKey): Promise<T | null> {
        const db = await this.open()
        const transaction = db.transaction(storeName, 'readonly')
        const request = transaction.objectStore(storeName).get(key)
        const result = await IndexedDbAdapter.requestToPromise<T | undefined>(
            request,
        )
        return result ?? null
    }

    async getAll<T>(storeName: string): Promise<T[]> {
        const db = await this.open()
        const transaction = db.transaction(storeName, 'readonly')
        const request = transaction.objectStore(storeName).getAll()
        return IndexedDbAdapter.requestToPromise<T[]>(request)
    }

    async put<T>(
        storeName: string,
        value: T,
        key?: IDBValidKey,
    ): Promise<IDBValidKey> {
        const db = await this.open()
        const transaction = db.transaction(storeName, 'readwrite')
        const request = transaction.objectStore(storeName).put(value, key)
        const [result] = await Promise.all([
            IndexedDbAdapter.requestToPromise<IDBValidKey>(request),
            IndexedDbAdapter.transactionDone(transaction),
        ])
        return result
    }

    async putMany<T>(storeName: string, values: T[]): Promise<void> {
        if (values.length === 0) {
            return
        }

        const db = await this.open()
        const transaction = db.transaction(storeName, 'readwrite')
        const store = transaction.objectStore(storeName)
        const done = IndexedDbAdapter.transactionDone(transaction)
        for (const value of values) {
            store.put(value)
        }
        await done
    }

    async delete(storeName: string, key: IDBValidKey): Promise<void> {
        const db = await this.open()
        const transaction = db.transaction(storeName, 'readwrite')
        transaction.objectStore(storeName).delete(key)
        await IndexedDbAdapter.transactionDone(transaction)
    }

    async clear(storeName: string): Promise<void> {
        const db = await this.open()
        const transaction = db.transaction(storeName, 'readwrite')
        transaction.objectStore(storeName).clear()
        await IndexedDbAdapter.transactionDone(transaction)
    }

    async count(storeName: string): Promise<number> {
        const db = await this.open()
        const transaction = db.transaction(storeName, 'readonly')
        const request = transaction.objectStore(storeName).count()
        return IndexedDbAdapter.requestToPromise<number>(request)
    }

    async getAllFromIndex<T>(
        options: IndexedDbIndexCursorOptions,
    ): Promise<T[]> {
        const db = await this.open()
        const transaction = db.transaction(options.storeName, 'readonly')
        const index = transaction
            .objectStore(options.storeName)
            .index(options.indexName)
        const request = index.openCursor(
            options.query ?? null,
            options.direction,
        )
        const results: T[] = []

        return new Promise<T[]>((resolve, reject) => {
            request.onsuccess = () => {
                const cursor = request.result
                if (!cursor || results.length >= (options.limit ?? Infinity)) {
                    resolve(results)
                    return
                }
                results.push(cursor.value as T)
                cursor.continue()
            }
            request.onerror = () => {
                reject(request.error ?? new Error('IndexedDB cursor failed'))
            }
            transaction.onabort = () => {
                reject(
                    transaction.error ??
                        new Error('IndexedDB transaction aborted'),
                )
            }
        })
    }

    async getFirstFromIndex<T>(
        options: Omit<IndexedDbIndexCursorOptions, 'limit'>,
    ): Promise<T | null> {
        const results = await this.getAllFromIndex<T>({
            ...options,
            limit: 1,
        })
        return results[0] ?? null
    }
}
