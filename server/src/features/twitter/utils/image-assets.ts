import type { TweetContentEntity } from '@app/common/features/page-interactions/types'
import { getGlobalImageAssetStoragePath } from '~/utils/image-url'
import type { WrapperDeps } from '@shared/wrapper.ts'
import { normalizeSocialAccountHandle } from '@app/common/features/social/utils/profile-assets'
import type { TwitterContentEnrichmentCollaborators } from '../content-enrichment'

type AnalyzeImageServices = WrapperDeps['services']

export const getTwitterMediaAssetPath = (assetId: string): string =>
    getGlobalImageAssetStoragePath(assetId)

export const getTwitterAvatarAssetPath = (authorHandle: string): string =>
    `avatars/twitter/${normalizeSocialAccountHandle(authorHandle) ?? authorHandle.trim()}`

export const getTwitterBannerAssetPath = (authorHandle: string): string =>
    `banners/twitter/${normalizeSocialAccountHandle(authorHandle) ?? authorHandle.trim()}`

export const getTwitterProfileAvatarAssetPath = (
    contentEntityId: string,
): string => `avatars/twitter-profile/${contentEntityId.trim()}`

export const getTwitterProfileBannerAssetPath = (
    contentEntityId: string,
): string => `banners/twitter-profile/${contentEntityId.trim()}`

export async function analyzeTwitterImageAsset(params: {
    deps: Pick<WrapperDeps, 'storage'> & { services: AnalyzeImageServices }
    contentEnrichment: TwitterContentEnrichmentCollaborators
    assetId: string
}): Promise<string | undefined> {
    return params.contentEnrichment.analyzeTransformedStorageImage({
        path: `images/${getTwitterMediaAssetPath(params.assetId)}`,
    })
}

export function hasMissingTwitterImageDescriptions(
    media: TweetContentEntity['media'],
): boolean {
    return media.some(
        (entry) =>
            (entry.type === 'image' &&
                !!entry.original_url &&
                !(entry.description?.trim().length ?? 0)) ||
            (entry.type === 'video' &&
                !!entry.thumbnail?.original_url &&
                !(entry.thumbnail.description?.trim().length ?? 0)),
    )
}
