import { LogicPlugin } from '@app/common/features/core/logic/logic-plugin'
import { getMemexUserBannerAssetPath } from '~/utils/user-avatar-url'
import type { UsersStorageInterface } from '../storage/types'
import { normalizeBannerMimeType } from '../utils/user-image-mime-type'

type UserBannerDeps = { storage: UsersStorageInterface }

export class UserBannerPlugin extends LogicPlugin<
    UserBannerDeps,
    Record<string, never>
> {
    constructor(deps: UserBannerDeps) {
        super({ deps, initialState: {} })
    }

    async upload(params: {
        userId: string
        bytes: ArrayBuffer | Buffer | Uint8Array
        mimeType: string
        backupExisting?: boolean
        now?: number
    }): Promise<{ path: string; mimeType: string }> {
        const { storage } = this.deps
        const path = getMemexUserBannerAssetPath(params.userId)
        const contentType = normalizeBannerMimeType(params.mimeType)
        if (params.backupExisting) {
            if (await storage.hasUserImageAsset(path)) {
                const unixTimestamp = Math.floor(
                    (params.now ?? Date.now()) / 1000,
                )
                await storage.moveUserImageAsset(
                    path,
                    `${path}_${unixTimestamp}`,
                )
            }
        }

        await storage.uploadUserImageAsset({
            path,
            bytes: params.bytes,
            contentType,
        })

        return {
            path,
            mimeType: contentType,
        }
    }
}
