import type { BackendDatabaseClient } from '../../../types/database'
import type { ObjectStorageServiceInterface } from '../../../services/object-storage'

export interface FacebookContentRow {
    id: string
    type: string
    metadata: unknown
    user_id?: string | null
}

export class FacebookStorage {
    constructor(
        private readonly db: BackendDatabaseClient,
        private readonly objectStorage: ObjectStorageServiceInterface,
    ) {}

    async getContentEntity(
        entityId: string,
    ): Promise<FacebookContentRow | null> {
        const { data, error } = await this.db
            .from('content_entities')
            .select('id, type, metadata, user_id')
            .eq('id', entityId)
            .maybeSingle()

        if (error) {
            throw error
        }
        return data
    }

    async uploadImageAsset(params: {
        assetPath: string
        bytes: Uint8Array
        contentType: string
    }): Promise<void> {
        const { error } = await this.objectStorage.upload({
            bucket: 'images',
            path: `images/${params.assetPath}`,
            body: params.bytes,
            contentType: params.contentType,
            upsert: true,
        })

        if (error) {
            throw error
        }
    }
}
