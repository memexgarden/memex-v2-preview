import type { ObjectStorageServiceInterface } from '../../../services/object-storage'

import type {
    SocialImageAssetTransform,
    SocialStorageInterface,
} from '../types'

function getStoragePath(assetPath: string): string {
    return `images/${assetPath}`
}

export class SocialStorage implements SocialStorageInterface {
    constructor(
        private readonly objectStorage: ObjectStorageServiceInterface,
    ) {}

    async hasImageAsset(params: {
        assetPath: string
        contentType?: string
    }): Promise<boolean> {
        const { data, error } = await this.objectStorage.download({
            bucket: 'images',
            path: getStoragePath(params.assetPath),
        })

        if (error || !data) {
            return false
        }

        if (!params.contentType) {
            return true
        }

        return (
            data.type.split(';')[0]?.trim().toLowerCase() === params.contentType
        )
    }

    async uploadImageAsset(params: {
        assetPath: string
        bytes: Uint8Array
        contentType: string
    }): Promise<void> {
        const { error } = await this.objectStorage.upload({
            bucket: 'images',
            path: getStoragePath(params.assetPath),
            body: params.bytes,
            contentType: params.contentType,
            upsert: true,
        })

        if (error) {
            throw error
        }
    }

    async downloadTransformedImageAsset(params: {
        assetPath: string
        transform: SocialImageAssetTransform
    }): Promise<Uint8Array> {
        const { data, error } = await this.objectStorage.download({
            bucket: 'images',
            path: getStoragePath(params.assetPath),
            transform: params.transform,
        })

        if (error || !data) {
            throw error ?? new Error('Failed to process image asset')
        }

        return new Uint8Array(await data.arrayBuffer())
    }
}
