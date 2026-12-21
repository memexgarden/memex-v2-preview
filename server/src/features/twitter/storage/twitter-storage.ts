import type { BackendDatabaseClient } from '../../../types/database'
import type { ObjectStorageServiceInterface } from '../../../services/object-storage'

import type {
    TwitterContentEntityRow,
    TwitterProfileContentEntityRow,
    TwitterStorageInterface,
} from './types'

export class TwitterStorage implements TwitterStorageInterface {
    constructor(
        private readonly db: BackendDatabaseClient,
        private readonly objectStorage: ObjectStorageServiceInterface,
    ) {}

    async getTweetContentEntity(
        entityId: string,
    ): Promise<TwitterContentEntityRow | null> {
        const { data, error } = await this.db
            .from('content_entities')
            .select('id, type, metadata, external_id, user_id')
            .eq('id', entityId)
            .maybeSingle()

        if (error) {
            throw error
        }

        return data
    }

    async getTweetMetadata(entityId: string): Promise<unknown | null> {
        const { data, error } = await this.db
            .from('content_entities')
            .select('metadata')
            .eq('id', entityId)
            .maybeSingle()

        if (error) {
            throw error
        }

        return data?.metadata ?? null
    }

    async getTwitterProfileContentEntity(
        entityId: string,
    ): Promise<TwitterProfileContentEntityRow | null> {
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

    async getRecentTwitterMentionReplyTweetIds(
        limit: number,
    ): Promise<Array<string | null>> {
        const { data, error } = await this.db
            .from('twitter_bot_mentions')
            .select('in_reply_to_tweet_id')
            .order('created_at', { ascending: false })
            .limit(limit)

        if (error) {
            throw error
        }

        return (data ?? []).map((row) => row.in_reply_to_tweet_id)
    }

    async hasImageAsset(objectPath: string): Promise<boolean> {
        const { data, error } = await this.objectStorage.download({
            bucket: 'images',
            path: objectPath,
        })

        if (error && error.code !== 'NoSuchKey') {
            throw error
        }

        return data != null
    }

    async uploadImageAsset(params: {
        objectPath: string
        bytes: Uint8Array
        contentType: string
    }): Promise<void> {
        const { error } = await this.objectStorage.upload({
            bucket: 'images',
            path: params.objectPath,
            body: params.bytes,
            contentType: params.contentType,
            upsert: true,
        })

        if (error) {
            throw error
        }
    }
}
