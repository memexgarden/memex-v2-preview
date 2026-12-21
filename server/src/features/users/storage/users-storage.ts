import type { ObjectStorageServiceInterface } from '../../../services/object-storage'
import type { UsersStorageInterface } from './types'

export class UsersStorage implements UsersStorageInterface {
    constructor(
        private readonly objectStorage: ObjectStorageServiceInterface,
    ) {}

    async hasUserImageAsset(path: string): Promise<boolean> {
        const { data, error } = await this.objectStorage.download({
            bucket: 'images',
            path: path,
        })
        if (error && error.code !== 'NoSuchKey') {
            throw error
        }
        return data != null
    }

    async moveUserImageAsset(fromPath: string, toPath: string): Promise<void> {
        const { error } = await this.objectStorage.move({
            bucket: 'images',
            fromPath: fromPath,
            toPath: toPath,
        })
        if (error) {
            throw error
        }
    }

    async uploadUserImageAsset(params: {
        path: string
        bytes: ArrayBuffer | Uint8Array
        contentType: string
    }): Promise<void> {
        const { error } = await this.objectStorage.upload({
            bucket: 'images',
            path: params.path,
            body: params.bytes,
            contentType: params.contentType,
            upsert: true,
        })
        if (error) {
            throw error
        }
    }
}
