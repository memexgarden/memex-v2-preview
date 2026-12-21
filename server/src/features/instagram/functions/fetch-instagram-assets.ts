import { getGlobalImageAssetStoragePath } from '~/utils/image-url'

export const getInstagramMediaAssetPath = (assetId: string): string =>
    getGlobalImageAssetStoragePath(assetId)

export const getInstagramAvatarAssetPath = (handle: string): string =>
    `avatars/instagram/${handle}`
