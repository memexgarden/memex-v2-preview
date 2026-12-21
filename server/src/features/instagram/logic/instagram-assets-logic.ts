import { Logic } from '@app/common/features/core/logic/logic'
import type { FunctionHandlerDeps } from '../../../functions/types'
import { reportAsyncEnrichmentIssue } from '../../../utils/async-enrichment-error-reporting'
import { getInstagramMediaAssetPath } from '../functions/fetch-instagram-assets'
import type { InstagramMediaPersistenceInput } from '../types'
import type { InstagramServiceInterface } from '../services'
import type { InstagramStorage } from '../storage'

type InstagramAssetsLogicDeps = {
    services: Pick<FunctionHandlerDeps['services'], 'backendSentry'> & {
        instagram: InstagramServiceInterface
    }
    hasStoredImageAssetPath: (assetPath: string) => Promise<boolean>
    storage: { instagram: InstagramStorage }
}

export class InstagramAssetsLogic extends Logic<
    InstagramAssetsLogicDeps,
    Record<string, never>
> {
    constructor(deps: InstagramAssetsLogicDeps) {
        super({ deps, initialState: {} })
    }

    private async uploadRemoteInstagramAsset(params: {
        sourceUrl: string
        assetPath: string
    }): Promise<{ bytes: Uint8Array; contentType: string }> {
        const asset = await this.deps.services.instagram.fetchRemoteAsset(
            params.sourceUrl,
        )
        await this.deps.storage.instagram.uploadImageAsset({
            assetPath: params.assetPath,
            bytes: asset.bytes,
            contentType: asset.contentType,
        })

        return asset
    }

    async persistInstagramImages(
        params: InstagramMediaPersistenceInput,
    ): Promise<string[]> {
        const errors: string[] = []

        await Promise.all(
            params.media.map(async (entry) => {
                const images =
                    entry.type === 'video'
                        ? entry.thumbnail
                            ? [entry.thumbnail]
                            : []
                        : entry.type === 'image' || entry.type === 'avatar'
                          ? [entry]
                          : []

                await Promise.all(
                    images.map(async (image) => {
                        if (
                            !image.asset_id?.trim() ||
                            !image.original_url?.trim()
                        ) {
                            return
                        }

                        const assetPath =
                            params.contentType === 'instagramProfile'
                                ? image.asset_id
                                : getInstagramMediaAssetPath(image.asset_id)
                        const assetExists =
                            await this.deps.hasStoredImageAssetPath(assetPath)

                        if (assetExists) {
                            return
                        }

                        try {
                            await this.uploadRemoteInstagramAsset({
                                sourceUrl: image.original_url,
                                assetPath,
                            })
                        } catch (error) {
                            errors.push(
                                `Failed to upload Instagram image ${image.asset_id}: ${
                                    error instanceof Error
                                        ? error.message
                                        : String(error)
                                }`,
                            )
                            reportAsyncEnrichmentIssue({
                                backendSentry: this.deps.services.backendSentry,
                                error,
                                contentType: params.contentType,
                                stage: 'upload-image',
                                entityId: params.entityId,
                                userId: params.callerId,
                                extras: {
                                    assetId: image.asset_id,
                                },
                            })
                        }
                    }),
                )
            }),
        )

        return errors
    }
}
