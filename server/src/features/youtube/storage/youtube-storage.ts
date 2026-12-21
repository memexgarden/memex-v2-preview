import type { CommonJson } from '@app/common/storage/database-client-types'
import type { YoutubeVideoContentType } from '@app/common/features/page-interactions/types'
import type { BackendDatabaseClient } from '../../../types/database'
import type { ObjectStorageServiceInterface } from '../../../services/object-storage'
import type { ContentBodyStorage } from '../../content-bodies/storage'

export type YoutubeContentEntityRow = {
    id: string
    type: string
    external_id: string | null
    metadata: unknown
    lifecycle_status: string | null
}

export class YoutubeStorage {
    constructor(
        private readonly db: BackendDatabaseClient,
        private readonly objectStorage: ObjectStorageServiceInterface,
        private readonly contentBodies: ContentBodyStorage,
    ) {}

    async getContentEntity(
        entityId: string,
    ): Promise<YoutubeContentEntityRow | null> {
        const { data, error } = await this.db
            .from('content_entities')
            .select('id, type, external_id, metadata, lifecycle_status')
            .eq('id', entityId)
            .maybeSingle()

        if (error) {
            throw error
        }

        return (data as YoutubeContentEntityRow | null) ?? null
    }

    async upsertVideoContentEntity(params: {
        id: string
        type: YoutubeVideoContentType
        externalId: string
        metadata: Record<string, unknown>
        lifecycleStatus?: string
    }): Promise<void> {
        // Transcripts go to object storage; metadata keeps their references.
        const metadata = await this.contentBodies.offloadMetadataBodies(
            params.id,
            params.metadata,
        )
        const { error } = await this.db.from('content_entities').upsert({
            id: params.id,
            type: params.type,
            external_id: params.externalId,
            metadata: metadata as CommonJson,
            ...(params.lifecycleStatus
                ? { lifecycle_status: params.lifecycleStatus }
                : {}),
        })

        if (error) {
            throw error
        }
    }

    async hasImageAsset(assetPath: string): Promise<boolean> {
        const { data, error } = await this.objectStorage.download({
            bucket: 'images',
            path: `images/${assetPath}`,
        })

        if (error && error.code !== 'NoSuchKey') {
            throw error
        }
        return data != null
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
