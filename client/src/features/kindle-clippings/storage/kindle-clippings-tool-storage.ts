import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import type { BrowserStorageArea } from '@/features/local-storage/storage/types'
import {
    LAST_IMPORT_STATE_ID,
    type StoredKindleClippingsImportState,
} from './import-state'

const LAST_SUCCESSFUL_PARSE_STORAGE_KEY =
    'kindle-clippings-viewer:last-successful-parse-at'

const INDEXED_DB_UNAVAILABLE_ERROR = 'IndexedDB is unavailable in this runtime'
const LAST_MANUAL_IMPORT_STARTED_AT_ID = 'last-manual-import-started-at'

export interface KindleClippingsToolStorageInterface {
    getLastSuccessfulParseTime(): Promise<number | null>
    storeLastSuccessfulParseTime(timestamp: number): Promise<void>
    getLastImportState(): Promise<StoredKindleClippingsImportState | null>
    saveLastImportState(
        state: Omit<StoredKindleClippingsImportState, 'id'>,
    ): Promise<void>
    deleteLastImportState(): Promise<void>
    getLastManualImportStartedAt(): Promise<number | null>
    saveLastManualImportStartedAt(startedAt: number): Promise<void>
}

export class KindleClippingsToolStorage implements KindleClippingsToolStorageInterface {
    constructor(
        private readonly storage: BrowserStorageArea,
        private readonly getIndexedDB: () => IDBFactory | undefined,
        private readonly logger: LoggerServiceInterface,
    ) {}

    async getLastSuccessfulParseTime(): Promise<number | null> {
        const values = await this.storage.get(LAST_SUCCESSFUL_PARSE_STORAGE_KEY)
        const value = values[LAST_SUCCESSFUL_PARSE_STORAGE_KEY]
        return typeof value === 'number' && Number.isFinite(value)
            ? value
            : null
    }

    storeLastSuccessfulParseTime(timestamp: number): Promise<void> {
        return this.storage.set({
            [LAST_SUCCESSFUL_PARSE_STORAGE_KEY]: timestamp,
        })
    }

    private dbName = 'kindle-clippings-tool-import-state'
    private storeName = 'imports'
    private version = 1
    private db: IDBDatabase | null = null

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
                    db.createObjectStore(this.storeName, {
                        keyPath: 'id',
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

    async getLastImportState(): Promise<StoredKindleClippingsImportState | null> {
        try {
            const db = await this.getDB()
            return await new Promise((resolve, reject) => {
                const transaction = db.transaction(this.storeName, 'readonly')
                const store = transaction.objectStore(this.storeName)
                const request = store.get(LAST_IMPORT_STATE_ID)

                request.onsuccess = () => {
                    resolve(request.result || null)
                }

                request.onerror = () => {
                    reject(request.error)
                }
            })
        } catch (error) {
            if (!this.isIndexedDBUnavailableError(error)) {
                this.logger.error(
                    'Failed to load Kindle clipping import state',
                    { error },
                )
            }
            return null
        }
    }

    async saveLastImportState(
        state: Omit<StoredKindleClippingsImportState, 'id'>,
    ): Promise<void> {
        try {
            const db = await this.getDB()
            await new Promise<void>((resolve, reject) => {
                const transaction = db.transaction(this.storeName, 'readwrite')
                const store = transaction.objectStore(this.storeName)
                store.put({ ...state, id: LAST_IMPORT_STATE_ID })
                transaction.oncomplete = () => resolve()
                transaction.onabort = () =>
                    reject(
                        transaction.error ??
                            new Error('Kindle import state save was aborted'),
                    )
            })
        } catch (error) {
            if (!this.isIndexedDBUnavailableError(error)) {
                this.logger.error(
                    'Failed to save Kindle clipping import state',
                    { error },
                )
            }
            throw error
        }
    }

    async deleteLastImportState(): Promise<void> {
        try {
            const db = await this.getDB()
            await new Promise<void>((resolve, reject) => {
                const transaction = db.transaction(this.storeName, 'readwrite')
                transaction
                    .objectStore(this.storeName)
                    .delete(LAST_IMPORT_STATE_ID)
                transaction.oncomplete = () => resolve()
                transaction.onabort = () =>
                    reject(
                        transaction.error ??
                            new Error(
                                'Kindle import state deletion was aborted',
                            ),
                    )
            })
        } catch (error) {
            if (!this.isIndexedDBUnavailableError(error)) {
                this.logger.error(
                    'Failed to delete Kindle clipping import state',
                    { error },
                )
            }
            throw error
        }
    }

    async getLastManualImportStartedAt(): Promise<number | null> {
        try {
            const db = await this.getDB()
            return await new Promise((resolve, reject) => {
                const transaction = db.transaction(this.storeName, 'readonly')
                const store = transaction.objectStore(this.storeName)
                const request = store.get(LAST_MANUAL_IMPORT_STARTED_AT_ID)

                request.onsuccess = () => {
                    const startedAt = request.result?.startedAt
                    resolve(typeof startedAt === 'number' ? startedAt : null)
                }

                request.onerror = () => {
                    reject(request.error)
                }
            })
        } catch (error) {
            if (!this.isIndexedDBUnavailableError(error)) {
                this.logger.error(
                    'Failed to load Kindle clipping manual import watermark',
                    { error },
                )
            }
            return null
        }
    }

    async saveLastManualImportStartedAt(startedAt: number): Promise<void> {
        try {
            const db = await this.getDB()
            await new Promise<void>((resolve, reject) => {
                const transaction = db.transaction(this.storeName, 'readwrite')
                const store = transaction.objectStore(this.storeName)
                store.put({
                    id: LAST_MANUAL_IMPORT_STARTED_AT_ID,
                    startedAt,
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
                this.logger.error(
                    'Failed to save Kindle clipping manual import watermark',
                    { error },
                )
            }
        }
    }
}
