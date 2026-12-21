import type { FunctionHandlerDeps } from '../../../functions/types'
import {
    normalizeSocialAccountHandle,
    type SocialAvatarNetwork,
} from '@app/common/features/social/utils/profile-assets'
import {
    SocialLogic,
    type SocialImageAssetProcessing,
} from '../logic/social-logic'

export {
    getSocialAvatarAssetPath,
    normalizeSocialAccountHandle,
} from '@app/common/features/social/utils/profile-assets'

export function buildUnavatarUrl(params: {
    network: SocialAvatarNetwork
    handle: string
}): string {
    const normalizedHandle = normalizeSocialAccountHandle(params.handle)
    if (!normalizedHandle) {
        throw new Error(
            `Cannot derive ${params.network} Unavatar URL from handle "${params.handle}"`,
        )
    }

    const provider = params.network === 'twitter' ? 'twitter' : params.network
    return `https://unavatar.io/${provider}/${encodeURIComponent(normalizedHandle)}`
}

function createSocialLogic(
    deps: Pick<FunctionHandlerDeps, 'services' | 'storage'>,
): SocialLogic {
    return new SocialLogic(deps.services.social, deps.storage.social)
}

export async function hasStoredImageAssetPath(params: {
    deps: Pick<FunctionHandlerDeps, 'services' | 'storage'>
    assetPath: string
    contentType?: string
}): Promise<boolean> {
    return createSocialLogic(params.deps).hasStoredImageAssetPath(params)
}

export async function uploadRemoteProfileImageAsset(params: {
    deps: Pick<FunctionHandlerDeps, 'services' | 'storage'>
    sourceUrl: string
    assetPath: string
    processing?: SocialImageAssetProcessing
}): Promise<{ bytes: Uint8Array; contentType: string }> {
    return createSocialLogic(params.deps).uploadRemoteProfileImageAsset(params)
}

export async function uploadRemoteProfileImageAssetFromSources(params: {
    deps: Pick<FunctionHandlerDeps, 'services' | 'storage'>
    sourceUrls: Array<string | undefined>
    assetPath: string
    processing?: SocialImageAssetProcessing
}): Promise<{
    bytes: Uint8Array
    contentType: string
    sourceUrl: string
}> {
    return createSocialLogic(
        params.deps,
    ).uploadRemoteProfileImageAssetFromSources(params)
}
