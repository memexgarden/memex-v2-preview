export type UsersRemoteImage = {
    bytes: ArrayBuffer
    mimeType: string
}

export interface UsersServiceInterface {
    unlinkAuthIdentity(params: {
        apiUrl: string
        identityId: string
        accessToken: string
        apiKey: string
    }): Promise<void>
    fetchRemoteXAvatarImage(profileImageUrl: string): Promise<UsersRemoteImage>
    fetchRemoteXBannerImage(bannerUrl: string): Promise<UsersRemoteImage>
}
