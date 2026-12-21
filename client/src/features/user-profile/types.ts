export type ProcessedUserAvatarImage = {
    bytesBase64: string
    mimeType: string
}

export type ProcessedUserBannerImage = ProcessedUserAvatarImage

export interface UserProfileImageServiceInterface {
    readFileAsBase64(file: File): Promise<string>
    convertImage(params: {
        file: File
        maxDimension: number
        outputName: string
        imageLabel: string
        mimeType: string
    }): Promise<File>
}
