export type SocialRemoteImageAsset = {
    bytes: Uint8Array
    contentType: string
}

export interface SocialServiceInterface {
    fetchRemoteImageAsset(sourceUrl: string): Promise<SocialRemoteImageAsset>
}

export type SocialImageAssetTransform = {
    width?: number
    height?: number
    resize?: 'cover' | 'contain' | 'fill'
    quality?: number
}

export interface SocialStorageInterface {
    hasImageAsset(params: {
        assetPath: string
        contentType?: string
    }): Promise<boolean>
    uploadImageAsset(params: {
        assetPath: string
        bytes: Uint8Array
        contentType: string
    }): Promise<void>
    downloadTransformedImageAsset(params: {
        assetPath: string
        transform: SocialImageAssetTransform
    }): Promise<Uint8Array>
}
