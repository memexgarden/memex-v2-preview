import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import type {
    CachedContentViewerFile,
    ContentViewerFilesStorageInterface,
} from './types'

const INDEXED_DB_UNAVAILABLE_ERROR = 'IndexedDB is unavailable in this runtime'

function normalizeCachedBytes(bytes: Uint8Array | ArrayBuffer): Uint8Array {
    return bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
}

export class ContentViewerFilesStorage implements ContentViewerFilesStorageInterface {
    private dbName = 'content-viewer-file-cache'
    private storeName = 'files'
    private version = 1
    private db: IDBDatabase | null = null

    constructor(private readonly deps: { logger: LoggerServiceInterface }) {}

    private getIndexedDB(): IDBFactory | undefined {
        if (typeof globalThis.indexedDB !== 'undefined') {
            return globalThis.indexedDB
        }

        try {
            return (globalThis as { self?: { indexedDB?: IDBFactory } }).self
                ?.indexedDB
        } catch {
            return undefined
        }
    }

    private isIndexedDBUnavailableError(error: unknown): boolean {
        return (
            error instanceof Error &&
            error.message === INDEXED_DB_UNAVAILABLE_ERROR
        )
    }

    private async getDB(): Promise<IDBDatabase> {
        if (this.db) {
            return this.db
        }

        const indexedDB = this.getIndexedDB()
        if (!indexedDB) {
            throw new Error(INDEXED_DB_UNAVAILABLE_ERROR)
        }

        return new Promise((resolve, reject) => {
            const request = indexedDB.open(this.dbName, this.version)

            request.onupgradeneeded = (event) => {
                const db = (event.target as IDBOpenDBRequest).result
                if (!db.objectStoreNames.contains(this.storeName)) {
                    const store = db.createObjectStore(this.storeName, {
                        keyPath: 'cacheKey',
                    })
                    store.createIndex('lastAccessed', 'lastAccessed', {
                        unique: false,
                    })
                }
            }

            request.onsuccess = (event) => {
                this.db = (event.target as IDBOpenDBRequest).result
                resolve(this.db)
            }

            request.onerror = () => {
                reject(request.error)
            }
        })
    }

    async getFile(
        cacheKeys: string[],
    ): Promise<CachedContentViewerFile | null> {
        try {
            const db = await this.getDB()
            for (const cacheKey of cacheKeys) {
                const cached =
                    await new Promise<CachedContentViewerFile | null>(
                        (resolve, reject) => {
                            const transaction = db.transaction(
                                this.storeName,
                                'readwrite',
                            )
                            const store = transaction.objectStore(
                                this.storeName,
                            )
                            const request = store.get(cacheKey)
                            let file: CachedContentViewerFile | null = null

                            request.onsuccess = () => {
                                const cached = request.result as
                                    | CachedContentViewerFile
                                    | undefined
                                if (cached) {
                                    file = {
                                        ...cached,
                                        bytes: normalizeCachedBytes(
                                            cached.bytes,
                                        ),
                                        lastAccessed: Date.now(),
                                    }
                                    store.put(file)
                                }
                            }

                            transaction.oncomplete = () => {
                                resolve(file)
                            }
                            transaction.onabort = () => {
                                reject(transaction.error)
                            }
                        },
                    )

                if (cached) {
                    return cached
                }
            }
        } catch (error) {
            if (!this.isIndexedDBUnavailableError(error)) {
                this.deps.logger.error('Error getting cached content file', {
                    error,
                })
            }
        }

        return null
    }

    async saveFile(file: CachedContentViewerFile): Promise<void> {
        try {
            const db = await this.getDB()
            await new Promise<void>((resolve, reject) => {
                const transaction = db.transaction(this.storeName, 'readwrite')
                const store = transaction.objectStore(this.storeName)
                store.put({
                    ...file,
                    bytes: normalizeCachedBytes(file.bytes),
                })

                transaction.oncomplete = () => {
                    resolve()
                }

                transaction.onerror = () => {
                    reject(transaction.error)
                }
            })
        } catch (error) {
            if (!this.isIndexedDBUnavailableError(error)) {
                this.deps.logger.error('Failed to cache content file', {
                    error,
                })
            }
        }
    }

    async deleteFile(cacheKey: string): Promise<void> {
        try {
            const db = await this.getDB()
            await new Promise<void>((resolve, reject) => {
                const transaction = db.transaction(this.storeName, 'readwrite')
                const store = transaction.objectStore(this.storeName)
                const request = store.delete(cacheKey)

                request.onsuccess = () => {
                    resolve()
                }

                request.onerror = () => {
                    reject(request.error)
                }
            })
        } catch (error) {
            if (!this.isIndexedDBUnavailableError(error)) {
                this.deps.logger.error('Error deleting cached content file', {
                    error,
                })
            }
        }
    }
}
