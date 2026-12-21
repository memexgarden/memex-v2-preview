import { getUploadLimitError } from '@app/common/features/object-storage/service'

export interface SignedObjectUploadStorageInterface {
    upload(params: {
        signedUploadUrl: string
        bytes: Uint8Array
        mimeType: string
    }): Promise<void>
}

export class SignedObjectUploadError extends Error {
    constructor(readonly status: number) {
        super(`Signed object upload failed: ${status}`)
        this.name = 'SignedObjectUploadError'
    }
}

export class SignedObjectUploadStorage implements SignedObjectUploadStorageInterface {
    constructor(private readonly fetch: typeof globalThis.fetch) {}

    async upload(params: {
        signedUploadUrl: string
        bytes: Uint8Array
        mimeType: string
    }): Promise<void> {
        const bodyBytes = new Uint8Array(params.bytes.byteLength)
        bodyBytes.set(params.bytes)
        const formData = new FormData()
        formData.append('cacheControl', '3600')
        formData.append(
            '',
            new Blob([bodyBytes.buffer], { type: params.mimeType }),
        )

        const response = await this.fetch(params.signedUploadUrl, {
            method: 'PUT',
            headers: { 'x-upsert': 'true' },
            body: formData,
        })
        if (!response.ok) {
            throw (
                getUploadLimitError(response.status, await response.text()) ??
                new SignedObjectUploadError(response.status)
            )
        }
    }
}
