export type CachedContentViewerFile = {
    cacheKey: string
    sourceUrl: string
    contentType: string
    bytes: Uint8Array
    byteLength: number
    metadataTitle?: string
    createdAt: number
    lastAccessed: number
}

export interface ContentViewerFilesStorageInterface {
    getFile(cacheKeys: string[]): Promise<CachedContentViewerFile | null>
    saveFile(file: CachedContentViewerFile): Promise<void>
    deleteFile(cacheKey: string): Promise<void>
}
