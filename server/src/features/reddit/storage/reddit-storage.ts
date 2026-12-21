import type { BackendDatabaseClient } from '../../../types/database'
import type { ObjectStorageServiceInterface } from '../../../services/object-storage'

export interface RedditContentEntityRow {
    id: string
    type: string
    metadata: unknown
    user_id: string | null
}

export interface SubredditContentEntityRow {
    id: string
    type: string
    metadata: unknown
}

export interface RedditStorageInterface {
    getRedditContentEntity(
        entityId: string,
    ): Promise<RedditContentEntityRow | null>
    getSubredditContentEntity(
        entityId: string,
    ): Promise<SubredditContentEntityRow | null>
    hasMediaAsset(assetPath: string): Promise<boolean>
    uploadMediaAsset(params: {
        assetPath: string
        bytes: Uint8Array
        contentType: string
    }): Promise<void>
}

export class RedditStorage implements RedditStorageInterface {
    constructor(
        private readonly db: BackendDatabaseClient,
        private readonly objectStorage: ObjectStorageServiceInterface,
    ) {}

    async getRedditContentEntity(
        entityId: string,
    ): Promise<RedditContentEntityRow | null> {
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

    async getSubredditContentEntity(
        entityId: string,
    ): Promise<SubredditContentEntityRow | null> {
        const { data, error } = await this.db
            .from('content_entities')
            .select('id, type, metadata')
            .eq('id', entityId)
            .maybeSingle()

        if (error) {
            throw error
        }

        return data
    }

    async hasMediaAsset(assetPath: string): Promise<boolean> {
        const { data, error } = await this.objectStorage.download({
            bucket: 'images',
            path: `images/${assetPath}`,
        })

        return !error && data != null
    }

    async uploadMediaAsset(params: {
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
