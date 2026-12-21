import {
    getMemexUserAvatarUrl,
    getMemexUserBannerUrl,
} from '@/utils/user-avatar-url'
import type {
    UpdateUserProfileOutput,
    SyncXProfileOutput,
    UnlinkXProfileOutput,
    UploadUserAvatarOutput,
    UploadUserBannerOutput,
} from '@app/common/features/users/cloud-functions/types'
import { LogicWithRPC } from '@/features/web-extension-rpc/stateful-logic/logic'
import type { BackgroundModuleDeps } from '@/background-worker/common'
import type {
    UserProfileBackgroundEvent,
    UserProfileBackgroundRemoteInterface,
    UserProfileBackgroundState,
} from './types'

export interface Deps extends BackgroundModuleDeps {}

export class UserProfileBackground extends LogicWithRPC<
    Deps,
    UserProfileBackgroundState,
    UserProfileBackgroundEvent,
    UserProfileBackgroundRemoteInterface
> {
    remoteInterface: UserProfileBackgroundRemoteInterface = {
        checkMemexHandleAvailability: this.checkMemexHandleAvailability,
        updateUserProfile: this.updateUserProfile,
        fetchCurrentPublicProfile: this.fetchCurrentPublicProfile,
        uploadUserAvatar: this.uploadUserAvatar,
        uploadUserBanner: this.uploadUserBanner,
        syncXProfile: this.syncXProfile,
        unlinkXProfile: this.unlinkXProfile,
        events: this.events,
    }

    constructor(deps: Deps) {
        super({ deps, initialState: {} })
    }

    async checkMemexHandleAvailability(
        input: Parameters<
            UserProfileBackgroundRemoteInterface['checkMemexHandleAvailability']
        >[0],
    ): ReturnType<
        UserProfileBackgroundRemoteInterface['checkMemexHandleAvailability']
    > {
        try {
            return await this.deps.storage.user.isMemexHandleAvailable(input)
        } catch (error) {
            this.deps.services.errorHandling.captureError(error, {
                context: 'user-profile:check-memex-handle-availability',
                errorClass: 'yellow',
            })
            throw error
        }
    }

    async updateUserProfile(
        input: Parameters<
            UserProfileBackgroundRemoteInterface['updateUserProfile']
        >[0],
    ): ReturnType<UserProfileBackgroundRemoteInterface['updateUserProfile']> {
        const result =
            await this.deps.services.cloudFunctions.call<UpdateUserProfileOutput>(
                'update-user-profile',
                { ...input },
            )
        const user = await this.deps.services.auth.getCurrentUser()
        const hydratedUser = user
            ? await this.deps.storage.user.getUserWithPublicProfile(user.uid)
            : null

        return {
            ...result,
            user: hydratedUser,
        }
    }

    async fetchCurrentPublicProfile(): ReturnType<
        UserProfileBackgroundRemoteInterface['fetchCurrentPublicProfile']
    > {
        const user = await this.deps.services.auth.getCurrentUser()
        if (!user) {
            return null
        }

        return this.deps.storage.user.fetchProfile(user.uid)
    }

    async syncXProfile(
        input: Parameters<
            UserProfileBackgroundRemoteInterface['syncXProfile']
        >[0],
    ): ReturnType<UserProfileBackgroundRemoteInterface['syncXProfile']> {
        const result =
            await this.deps.services.cloudFunctions.call<SyncXProfileOutput>(
                'sync-x-profile',
                { ...input },
            )
        const user = await this.deps.services.auth.getCurrentUser()
        const hydratedUser = user
            ? await this.deps.storage.user.getUserWithPublicProfile(user.uid)
            : null

        return {
            ...result,
            user: hydratedUser,
        }
    }

    async unlinkXProfile(): ReturnType<
        UserProfileBackgroundRemoteInterface['unlinkXProfile']
    > {
        const result =
            await this.deps.services.cloudFunctions.call<UnlinkXProfileOutput>(
                'unlink-x-profile',
                {},
            )
        const user = await this.deps.services.auth.getCurrentUser()
        const hydratedUser = user
            ? await this.deps.storage.user.getUserWithPublicProfile(user.uid)
            : null

        return {
            ...result,
            user: hydratedUser,
        }
    }

    async uploadUserAvatar(
        input: Parameters<
            UserProfileBackgroundRemoteInterface['uploadUserAvatar']
        >[0],
    ): Promise<UploadUserAvatarOutput> {
        const user = await this.deps.services.auth.getCurrentUser()
        if (!user) {
            throw new Error('User is not authenticated')
        }

        const result =
            await this.deps.services.cloudFunctions.call<UploadUserAvatarOutput>(
                'upload-user-avatar',
                { ...input },
            )
        await this.deps.storage.imageSupport.cacheImage({
            url: getMemexUserAvatarUrl(
                user.uid,
                this.deps.services.runtimeConfig,
            ),
            bytesBase64: input.bytesBase64,
            mimeType: result.mimeType,
            fetchedAt: Date.now(),
            lastAccessed: Date.now(),
        })

        return result
    }

    async uploadUserBanner(
        input: Parameters<
            UserProfileBackgroundRemoteInterface['uploadUserBanner']
        >[0],
    ): Promise<UploadUserBannerOutput> {
        const user = await this.deps.services.auth.getCurrentUser()
        if (!user) {
            throw new Error('User is not authenticated')
        }

        const result =
            await this.deps.services.cloudFunctions.call<UploadUserBannerOutput>(
                'upload-user-banner',
                { ...input },
            )
        await this.deps.storage.imageSupport.cacheImage({
            url: getMemexUserBannerUrl(
                user.uid,
                this.deps.services.runtimeConfig,
            ),
            bytesBase64: input.bytesBase64,
            mimeType: result.mimeType,
            fetchedAt: Date.now(),
            lastAccessed: Date.now(),
        })

        return result
    }
}
