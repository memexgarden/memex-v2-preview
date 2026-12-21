import { getFaviconAssetPathForHost } from '@app/common/features/favicons/asset-path'
import type { ImageUrlRuntimeConfig } from '@app/common/services/runtime-config'
import { getPublicAssetUrl } from './image-url'

export const getFaviconByUrl = (
    url: string | null | undefined,
    runtimeConfig: ImageUrlRuntimeConfig,
): string | undefined => {
    if (!url) {
        return undefined
    }

    try {
        let domain = new URL(url).hostname
        if (domain === 'twitter.com') {
            domain = 'x.com'
        }
        const assetPath = getFaviconAssetPathForHost(domain)
        return assetPath
            ? getPublicAssetUrl({ path: assetPath }, runtimeConfig)
            : undefined
    } catch {
        return undefined
    }
}
