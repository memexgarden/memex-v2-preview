import type { ObjectStorageServiceInterface } from '../_shared/vendored/server-src/services/object-storage.ts'

export interface PdfScreenshotStorageInterface {
    uploadScreenshot(input: {
        bucket: string
        pageNumber: number
        storagePath: string
        imageBytes: Uint8Array
    }): Promise<void>
}

export class PdfScreenshotStorage implements PdfScreenshotStorageInterface {
    constructor(
        private readonly objectStorage: ObjectStorageServiceInterface,
    ) {}

    async uploadScreenshot(input: {
        bucket: string
        pageNumber: number
        storagePath: string
        imageBytes: Uint8Array
    }): Promise<void> {
        const { error } = await this.objectStorage.upload({
            bucket: input.bucket,
            path: input.storagePath,
            body: input.imageBytes,
            contentType: 'image/png',
            upsert: true,
        })

        if (error != null) {
            throw new Error(
                `Failed to upload page ${input.pageNumber} screenshot to storage: ${error.message}`,
            )
        }
    }
}
