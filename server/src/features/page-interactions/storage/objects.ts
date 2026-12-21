import type { ObjectStorageServiceInterface } from '../../../services/object-storage'

// PDF sources and other page objects in Memex object storage.
export class PageInteractionsObjectStorage {
    constructor(
        private readonly objectStorage: ObjectStorageServiceInterface,
    ) {}

    async createSignedUploadUrl(params: {
        bucket: string
        path: string
        upsert?: boolean
    }): Promise<{ signedUrl: string; token: string } | null> {
        const { data, error } = await this.objectStorage.createSignedUploadUrl({
            bucket: params.bucket,
            path: params.path,
            upsert: params.upsert ?? false,
        })

        if (error) throw error
        return data?.signedUrl && data.token
            ? { signedUrl: data.signedUrl, token: data.token }
            : null
    }

    async createSignedUrl(params: {
        bucket: string
        path: string
        expiresIn: number
    }): Promise<string | null> {
        const { data, error } = await this.objectStorage.createSignedUrl({
            bucket: params.bucket,
            path: params.path,
            expiresIn: params.expiresIn,
        })

        if (error || !data?.signedUrl) return null
        return data.signedUrl
    }

    async uploadStorageObject(params: {
        bucket: string
        path: string
        body: ArrayBuffer | Blob | Uint8Array
        contentType: string
        upsert?: boolean
    }): Promise<void> {
        const { error } = await this.objectStorage.upload({
            bucket: params.bucket,
            path: params.path,
            body: params.body,
            contentType: params.contentType,
            upsert: params.upsert,
        })

        if (error) throw error
    }
}
