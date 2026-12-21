import type {
    CachedContentViewerFile,
    ContentViewerFilesStorageInterface,
} from './types'

export class TestContentViewerFilesStorage implements ContentViewerFilesStorageInterface {
    files = new Map<string, CachedContentViewerFile>()

    async getFile(
        cacheKeys: string[],
    ): Promise<CachedContentViewerFile | null> {
        for (const cacheKey of cacheKeys) {
            const file = this.files.get(cacheKey)
            if (file) {
                return file
            }
        }

        return null
    }

    async saveFile(file: CachedContentViewerFile): Promise<void> {
        this.files.set(file.cacheKey, file)
    }

    async deleteFile(cacheKey: string): Promise<void> {
        this.files.delete(cacheKey)
    }
}
