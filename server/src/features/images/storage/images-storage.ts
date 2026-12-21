import type { ImageRenderTransform } from '~/utils/image-url'
import type { Json } from '@app/common/storage/database.types'
import type { BackendDatabaseClient } from '../../../types/database'
import type { ObjectStorageServiceInterface } from '../../../services/object-storage'

export type ImageContentEntityRow = {
    id: string
    type: string
    user_id: string | null
    metadata: unknown
}

export interface ImagesStorageInterface {
    uploadImageAsset(params: {
        storagePath: string
        bytes: Uint8Array
        contentType: string
    }): Promise<void>
    createSignedImageUploadUrl(storagePath: string): Promise<{
        signedUrl: string
        token: string
    }>
    getTransformedImageUrl(
        storagePath: string,
        transform: ImageRenderTransform,
    ): string
    downloadImageAsset(params: {
        bucket?: string
        storagePath: string
        transform?: ImageRenderTransform
        throwOnError?: boolean
    }): Promise<Blob | null>
    getContentEntity(entityId: string): Promise<ImageContentEntityRow | null>
    upsertContentEntity(params: {
        id: string
        userId: string
        metadata: Json
    }): Promise<void>
    upsertUserContentEntity(params: {
        id: string
        userId: string
    }): Promise<void>
}

export class ImagesStorage implements ImagesStorageInterface {
    constructor(
        private readonly db: BackendDatabaseClient,
        private readonly objectStorage: ObjectStorageServiceInterface,
    ) {}

    async uploadImageAsset(params: {
        storagePath: string
        bytes: Uint8Array
        contentType: string
    }): Promise<void> {
        const { error } = await this.objectStorage.upload({
            bucket: 'images',
            path: params.storagePath,
            body: params.bytes,
            contentType: params.contentType,
            upsert: true,
        })
        if (error) {
            throw error
        }
    }

    async createSignedImageUploadUrl(storagePath: string): Promise<{
        signedUrl: string
        token: string
    }> {
        const { data, error } = await this.objectStorage.createSignedUploadUrl({
            bucket: 'images',
            path: storagePath,
            upsert: true,
        })
        if (error) {
            throw error
        }
        if (!data?.signedUrl || !data.token) {
            throw new Error('Failed to create signed image upload URL')
        }
        return data
    }

    async downloadImageAsset(params: {
        bucket?: string
        storagePath: string
        transform?: ImageRenderTransform
        throwOnError?: boolean
    }): Promise<Blob | null> {
        const { data, error } = await this.objectStorage.download({
            bucket: params.bucket ?? 'images',
            path: params.storagePath,
            transform: params.transform,
        })
        if (params.throwOnError && error && error.code !== 'NoSuchKey') {
            throw error
        }
        return error ? null : data
    }

    getTransformedImageUrl(
        storagePath: string,
        transform: ImageRenderTransform,
    ): string {
        return this.objectStorage.getPublicUrl({
            bucket: 'images',
            path: storagePath,
            transform,
        })
    }

    async getContentEntity(
        entityId: string,
    ): Promise<ImageContentEntityRow | null> {
        const { data, error } = await this.db
            .from('content_entities')
            .select('id, type, user_id, metadata')
            .eq('id', entityId)
            .maybeSingle()
        if (error) {
            throw error
        }
        return data
    }

    async upsertContentEntity(params: {
        id: string
        userId: string
        metadata: Json
    }): Promise<void> {
        const { data: inserted, error: insertError } = await this.db
            .from('content_entities')
            .upsert(
                {
                    id: params.id,
                    type: 'image',
                    user_id: params.userId,
                    metadata: params.metadata,
                },
                { onConflict: 'id', ignoreDuplicates: true },
            )
            .select('id')
            .maybeSingle()
        if (insertError) {
            throw insertError
        }
        if (inserted) {
            return
        }

        const { data: updated, error: updateError } = await this.db
            .from('content_entities')
            .update({ metadata: params.metadata })
            .eq('id', params.id)
            .eq('user_id', params.userId)
            .eq('type', 'image')
            .select('id')
            .maybeSingle()
        if (updateError) {
            throw updateError
        }
        if (!updated) {
            throw new Error(`Content entity ${params.id} cannot be saved`)
        }
    }

    async upsertUserContentEntity(params: {
        id: string
        userId: string
    }): Promise<void> {
        const { error } = await this.db
            .from('user_content_entities')
            // A library id can belong to another user's entry, so an existing
            // row is never rewritten.
            .upsert(
                {
                    id: params.id,
                    user_id: params.userId,
                    content_id: params.id,
                },
                { onConflict: 'id', ignoreDuplicates: true },
            )
        if (error) {
            throw error
        }
    }
}
