import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import { getUploadLimitError } from '@app/common/features/object-storage/service'
export interface CachedImage {
    url: string
    bytesBase64: string
    mimeType: string
    lastAccessed: number
    fetchedAt?: number
}

const INDEXED_DB_UNAVAILABLE_ERROR = 'IndexedDB is unavailable in this runtime'

export class ImageSupportStorage {
    private dbName = 'image-support-cache'
    private storeName = 'images'
    private version = 2 // Bumped version to ensure upgrade
    private db: IDBDatabase | null = null

    constructor(
        private readonly deps: {
            logger: LoggerServiceInterface
            getIndexedDBFactory: () => IDBFactory | undefined
            createUploadRequest: (() => XMLHttpRequest) | undefined
            fetch: typeof globalThis.fetch
        },
    ) {}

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

        const indexedDB = this.deps.getIndexedDBFactory()
        if (!indexedDB) {
            throw new Error(INDEXED_DB_UNAVAILABLE_ERROR)
        }

        return new Promise((resolve, reject) => {
            const request = indexedDB.open(this.dbName, this.version)

            request.onupgradeneeded = (event) => {
                const db = (event.target as IDBOpenDBRequest).result
                if (!db.objectStoreNames.contains(this.storeName)) {
                    const store = db.createObjectStore(this.storeName, {
                        keyPath: 'url',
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

            request.onerror = (event) => {
                this.deps.logger.error('IndexedDB open error', {
                    error: (event.target as IDBOpenDBRequest).error,
                })
                reject((event.target as IDBOpenDBRequest).error)
            }
        })
    }

    async getCachedImage(url: string): Promise<CachedImage | null> {
        try {
            const db = await this.getDB()
            return await new Promise<CachedImage | null>((resolve, reject) => {
                const transaction = db.transaction(this.storeName, 'readonly')
                const store = transaction.objectStore(this.storeName)
                const request = store.get(url)

                request.onsuccess = () => {
                    resolve(request.result || null)
                }

                request.onerror = () => {
                    reject(request.error)
                }
            })
        } catch (e) {
            if (!this.isIndexedDBUnavailableError(e)) {
                this.deps.logger.error('Error getting cached image', {
                    error: e,
                })
            }
            return null
        }
    }

    async cacheImage(image: CachedImage): Promise<void> {
        try {
            const db = await this.getDB()
            return await new Promise((resolve, reject) => {
                const transaction = db.transaction(this.storeName, 'readwrite')
                const store = transaction.objectStore(this.storeName)
                const request = store.put(image)

                transaction.oncomplete = () => {
                    resolve()
                }

                transaction.onerror = (event) => {
                    this.deps.logger.error('Transaction error in cacheImage', {
                        error: transaction.error,
                    })
                    reject(transaction.error)
                }

                request.onerror = () => {
                    this.deps.logger.error('Put request error in cacheImage', {
                        error: request.error,
                    })
                }
            })
        } catch (e) {
            if (!this.isIndexedDBUnavailableError(e)) {
                this.deps.logger.error('Failed to cache image', { error: e })
            }
        }
    }

    async deleteImage(url: string): Promise<void> {
        try {
            const db = await this.getDB()
            return await new Promise((resolve, reject) => {
                const transaction = db.transaction(this.storeName, 'readwrite')
                const store = transaction.objectStore(this.storeName)
                const request = store.delete(url)

                request.onsuccess = () => {
                    resolve()
                }

                request.onerror = () => {
                    reject(request.error)
                }
            })
        } catch (e) {
            if (!this.isIndexedDBUnavailableError(e)) {
                this.deps.logger.error('Error deleting image', { error: e })
            }
        }
    }

    async getOldestImages(limit: number): Promise<CachedImage[]> {
        try {
            const db = await this.getDB()
            return await new Promise((resolve, reject) => {
                const transaction = db.transaction(this.storeName, 'readonly')
                const store = transaction.objectStore(this.storeName)
                const index = store.index('lastAccessed')
                const request = index.openCursor()
                const result: CachedImage[] = []

                request.onsuccess = (event) => {
                    const cursor = (
                        event.target as IDBRequest<IDBCursorWithValue>
                    ).result
                    if (cursor && result.length < limit) {
                        result.push(cursor.value)
                        cursor.continue()
                    } else {
                        resolve(result)
                    }
                }

                request.onerror = () => {
                    reject(request.error)
                }
            })
        } catch (e) {
            if (!this.isIndexedDBUnavailableError(e)) {
                this.deps.logger.error('Error getting oldest images', {
                    error: e,
                })
            }
            return []
        }
    }

    async getCount(): Promise<number> {
        try {
            const db = await this.getDB()
            return await new Promise((resolve, reject) => {
                const transaction = db.transaction(this.storeName, 'readonly')
                const store = transaction.objectStore(this.storeName)
                const request = store.count()

                request.onsuccess = () => {
                    resolve(request.result)
                }

                request.onerror = () => {
                    reject(request.error)
                }
            })
        } catch (e) {
            if (!this.isIndexedDBUnavailableError(e)) {
                this.deps.logger.error('Error getting image count', {
                    error: e,
                })
            }
            return 0
        }
    }

    upload(params: {
        signedUploadUrl: string
        bytes: Uint8Array
        mimeType: string
        fileName?: string
        onProgress?: (progress: number) => void
    }): Promise<void> {
        if (params.bytes.byteLength === 0) {
            throw new Error('Image bytes are empty')
        }

        const body = new FormData()
        body.append('cacheControl', '3600')
        body.append(
            '',
            new Blob(
                [
                    params.bytes.buffer.slice(
                        params.bytes.byteOffset,
                        params.bytes.byteOffset + params.bytes.byteLength,
                    ) as ArrayBuffer,
                ],
                { type: params.mimeType },
            ),
            params.fileName || 'image',
        )

        const createRequest = this.deps.createUploadRequest
        if (!createRequest) {
            return this.deps
                .fetch(params.signedUploadUrl, {
                    method: 'PUT',
                    headers: { 'x-upsert': 'true' },
                    body,
                })
                .then(async (response) => {
                    if (!response.ok) {
                        throw (
                            getUploadLimitError(
                                response.status,
                                await response.text(),
                            ) ??
                            new Error(
                                `Failed to upload image: ${response.status}`,
                            )
                        )
                    }
                    params.onProgress?.(1)
                })
        }

        return new Promise((resolve, reject) => {
            const request = createRequest()
            request.upload.onprogress = (event) => {
                if (!event.lengthComputable || event.total <= 0) return
                params.onProgress?.(event.loaded / event.total)
            }
            request.onload = () => {
                if (request.status < 200 || request.status >= 300) {
                    reject(
                        getUploadLimitError(
                            request.status,
                            request.responseText,
                        ) ??
                            new Error(
                                `Failed to upload image: ${request.status}`,
                            ),
                    )
                    return
                }
                params.onProgress?.(1)
                resolve()
            }
            request.onerror = () => reject(new Error('Failed to upload image'))
            request.onabort = () =>
                reject(new Error('Image upload was aborted'))
            request.open('PUT', params.signedUploadUrl)
            request.setRequestHeader('x-upsert', 'true')
            request.send(body)
        })
    }
}
