import type { ImageContentEntity } from '../../page-interactions/types'

export type AnalyzeImageContentInput = {
    bytesBase64: string
    mimeType: string
}

export interface AnalyzeImageContentOutput {
    description: string
}

export interface FetchImageProxyInput {
    url: string
}

export interface FetchImageProxyOutput {
    bytesBase64: string
    mimeType: string
}

export interface PrepareImageUploadInput {
    contentEntityId: string
    mimeType: string
    fileName?: string
}

export interface PrepareImageUploadOutput {
    bucket: 'images'
    storagePath: string
    signedUploadUrl: string
    signedUploadToken: string
}

export interface UploadImageInput {
    id: string
    bytesBase64: string
    mimeType: string
    fileName?: string
    skipContentEntitySave?: boolean
    normalizeImage?: boolean
    description?: string
    originalUrl?: string
    isReference?: boolean
    sourceUrl?: string
    sourceTitle?: string
}

export interface UploadImageOutput {
    entity: ImageContentEntity & {
        contentEntityId: string
        isNew: boolean
        isUpdate: boolean
    }
}
