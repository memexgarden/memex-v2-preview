export interface UsersStorageInterface {
    hasUserImageAsset(path: string): Promise<boolean>
    moveUserImageAsset(fromPath: string, toPath: string): Promise<void>
    uploadUserImageAsset(params: {
        path: string
        bytes: ArrayBuffer | Uint8Array
        contentType: string
    }): Promise<void>
}
