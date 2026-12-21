import type { UserProfileSocialLinks, UserSettings } from '../types'

export interface GetUserProfilesByIdsInput {
    userIds: string[]
}

export interface UserProfileDisplayFields {
    name: string | null
    memexHandle: string | null
}

export interface UserProfileEditableFields extends UserProfileDisplayFields {
    bio: string | null
    memexHandle: string | null
    socialLinks: UserProfileSocialLinks
}

export interface GetUserProfilesByIdsOutput {
    profilesByUserId: Record<string, PublicUserProfile>
}

export interface GetCurrentUserSettingsInput {}

export interface GetCurrentUserSettingsOutput {
    settings: UserSettings
}

export interface UpdateUserProfileInput {
    displayName?: string | null
    bio?: string | null
    memexHandle?: string | null
    socialLinks?: Partial<UserProfileSocialLinks> | null
}

export interface UpdateUserProfileOutput {
    profile: UserProfileEditableFields
}

export interface SyncXProfileInput {
    providerToken?: string | null
}

export interface SyncXProfileOutput {
    profile: {
        bio: string | null
        twitterHandle: string | null
        profileImageUrl: string | null
        profileBannerUrl?: string | null
    }
}

export interface UnlinkXProfileInput {}

export interface UnlinkXProfileOutput {
    unlinkedIdentityIds: string[]
}

export interface FetchProfileInput {
    userId: string
}

export interface FetchProfileOutput {
    profile: PublicUserProfile | null
}

export interface PublicUserProfile {
    userId: string
    name: string | null
    bio: string | null
    color?: string
    socials: {
        memex: string | null
        x_com: string | null
        website: string | null
        facebook: string | null
        reddit: string | null
        tiktok: string | null
        instagram: string | null
        substack: string | null
        youtube?: string | null
        other: string[]
    }
}

export interface UploadUserAvatarInput {
    bytesBase64: string
    mimeType: string
}

export interface UploadUserAvatarOutput {
    path: string
    mimeType: string
}

export interface UploadUserBannerInput {
    bytesBase64: string
    mimeType: string
}

export interface UploadUserBannerOutput {
    path: string
    mimeType: string
}
