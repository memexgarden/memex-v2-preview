import { Logic } from '@app/common/features/core/logic/logic'
import type { ImageMediaEntry } from '@app/common/features/page-interactions/types'
import type { BackendLogicProps } from '../../core/logic/types'
import type { RedditRemoteAsset } from '../services'
import type { RedditStorageInterface } from '../storage'
import {
    getRedditMediaAssetPath,
    getRedditVideoAssetPath,
} from '../utils/media-assets'

type RedditMediaLogicDeps = BackendLogicProps<never, 'reddit'> & {
    storage: { reddit: Pick<RedditStorageInterface, 'uploadMediaAsset'> }
}

export class RedditMediaLogic extends Logic<
    RedditMediaLogicDeps,
    Record<string, never>
> {
    constructor(deps: RedditMediaLogicDeps) {
        super({ deps, initialState: {} })
    }

    private async uploadStoredAsset(params: {
        assetPath: string
        asset: RedditRemoteAsset
    }): Promise<void> {
        await this.deps.storage.reddit.uploadMediaAsset({
            assetPath: params.assetPath,
            bytes: params.asset.bytes,
            contentType: params.asset.contentType,
        })
    }

    async uploadRedditImageAsset(params: {
        media: ImageMediaEntry
    }): Promise<RedditRemoteAsset> {
        if (!params.media.asset_id?.trim()) {
            throw new Error('Reddit image asset_id is required')
        }
        if (!params.media.original_url?.trim()) {
            throw new Error('Reddit image original_url is required')
        }

        const asset = await this.deps.services.reddit.fetchRemoteAsset(
            params.media.original_url,
        )
        await this.uploadStoredAsset({
            assetPath: getRedditMediaAssetPath(params.media.asset_id),
            asset,
        })

        return asset
    }

    async uploadRedditVideoAsset(params: {
        assetId: string
        sourceUrl: string
    }): Promise<RedditRemoteAsset> {
        const asset = await this.deps.services.reddit.fetchRemoteAsset(
            params.sourceUrl,
        )
        await this.uploadStoredAsset({
            assetPath: getRedditVideoAssetPath(params.assetId),
            asset,
        })

        return asset
    }
}

export type RedditMediaWorkflow = Pick<
    RedditMediaLogic,
    'uploadRedditImageAsset' | 'uploadRedditVideoAsset'
>
