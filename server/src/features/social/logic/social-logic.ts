import type {
    SocialImageAssetTransform,
    SocialRemoteImageAsset,
    SocialServiceInterface,
    SocialStorageInterface,
} from '../types'

export type SocialImageAssetProcessing = {
    format: 'webp'
    transform?: SocialImageAssetTransform
}

const DEFAULT_PROFILE_IMAGE_TRANSFORM: SocialImageAssetTransform = {
    width: 1600,
    height: 1600,
    resize: 'contain',
    quality: 80,
}

export class SocialLogic {
    constructor(
        private readonly service: SocialServiceInterface,
        private readonly storage: SocialStorageInterface,
    ) {}

    hasStoredImageAssetPath(params: {
        assetPath: string
        contentType?: string
    }): Promise<boolean> {
        return this.storage.hasImageAsset(params)
    }

    async uploadRemoteProfileImageAsset(params: {
        sourceUrl: string
        assetPath: string
        processing?: SocialImageAssetProcessing
    }): Promise<SocialRemoteImageAsset> {
        const asset = await this.service.fetchRemoteImageAsset(params.sourceUrl)

        await this.storage.uploadImageAsset({
            assetPath: params.assetPath,
            bytes: asset.bytes,
            contentType: asset.contentType,
        })

        if (params.processing?.format !== 'webp') {
            return asset
        }

        const processedAsset = {
            bytes: await this.storage.downloadTransformedImageAsset({
                assetPath: params.assetPath,
                transform:
                    params.processing.transform ??
                    DEFAULT_PROFILE_IMAGE_TRANSFORM,
            }),
            contentType: 'image/webp',
        }

        await this.storage.uploadImageAsset({
            assetPath: params.assetPath,
            bytes: processedAsset.bytes,
            contentType: processedAsset.contentType,
        })

        return processedAsset
    }

    async uploadRemoteProfileImageAssetFromSources(params: {
        sourceUrls: Array<string | undefined>
        assetPath: string
        processing?: SocialImageAssetProcessing
    }): Promise<SocialRemoteImageAsset & { sourceUrl: string }> {
        let lastError: unknown = null

        for (const sourceUrl of params.sourceUrls) {
            const normalizedSourceUrl = sourceUrl?.trim()
            if (!normalizedSourceUrl) {
                continue
            }

            try {
                const asset = await this.uploadRemoteProfileImageAsset({
                    sourceUrl: normalizedSourceUrl,
                    assetPath: params.assetPath,
                    processing: params.processing,
                })

                return {
                    ...asset,
                    sourceUrl: normalizedSourceUrl,
                }
            } catch (error) {
                lastError = error
            }
        }

        throw lastError ?? new Error('No avatar source URLs were available')
    }
}
