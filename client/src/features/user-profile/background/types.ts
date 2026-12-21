import type {
    UpdateUserProfileInput,
    UpdateUserProfileOutput,
    SyncXProfileInput,
    SyncXProfileOutput,
    UnlinkXProfileOutput,
    PublicUserProfile,
    UploadUserAvatarInput,
    UploadUserAvatarOutput,
    UploadUserBannerInput,
    UploadUserBannerOutput,
} from '@app/common/features/users/cloud-functions/types'
import type { UserDoc } from '@app/common/features/users/types'
import type { BackgroundModuleRemoteInterface } from '@/background-worker/common'

export type UserProfileBackgroundEvent = Record<string, unknown>

export interface UserProfileBackgroundRemoteInterface extends BackgroundModuleRemoteInterface<UserProfileBackgroundEvent> {
    checkMemexHandleAvailability(input: {
        handle: string
        currentUserId?: string | null
    }): Promise<boolean>
    updateUserProfile(
        input: UpdateUserProfileInput,
    ): Promise<UpdateUserProfileOutput & { user: UserDoc | null }>
    fetchCurrentPublicProfile(): Promise<PublicUserProfile | null>
    uploadUserAvatar(
        input: UploadUserAvatarInput,
    ): Promise<UploadUserAvatarOutput>
    uploadUserBanner(
        input: UploadUserBannerInput,
    ): Promise<UploadUserBannerOutput>
    syncXProfile(
        input: SyncXProfileInput,
    ): Promise<SyncXProfileOutput & { user: UserDoc | null }>
    unlinkXProfile(): Promise<UnlinkXProfileOutput & { user: UserDoc | null }>
}

export interface UserProfileBackgroundState {}
