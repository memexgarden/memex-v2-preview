import type { BackendDatabaseClient } from '../../../types/database'
import type { CommonJson } from '@app/common/storage/database-client-types'
import type { ObjectStorageServiceInterface } from '../../../services/object-storage'

export type BookContentEntityRow = {
    id: string
    type: string
    external_id: string | null
    metadata: unknown
}

export type BookIdentityAliasSource = 'isbn' | 'google_books' | 'kindle'
export type BookIdentityAliasConfidence = 'high' | 'medium' | 'low'

export type BookIdentityAliasInput = {
    aliasKey: string
    bookContentId: string
    aliasSource: BookIdentityAliasSource
    confidence?: BookIdentityAliasConfidence
    metadata?: Record<string, unknown>
}

function toCommonJson(value: unknown): CommonJson {
    return value as CommonJson
}

export class BookStorage {
    constructor(
        private readonly db: BackendDatabaseClient,
        private readonly objectStorage: ObjectStorageServiceInterface,
    ) {}

    async findBookContentIdByAliasKeys(
        aliasKeys: readonly string[],
    ): Promise<string | null> {
        const normalizedAliasKeys = [
            ...new Set(
                aliasKeys
                    .map((aliasKey) => aliasKey.trim())
                    .filter((aliasKey) => aliasKey.length > 0),
            ),
        ]
        if (normalizedAliasKeys.length === 0) {
            return null
        }

        const { data, error } = await this.db
            .from('book_identity_aliases')
            .select('book_content_id, created_at')
            .in('alias_key', normalizedAliasKeys)
            .order('created_at', { ascending: true })
            .limit(1)

        if (error) {
            throw error
        }

        return data?.[0]?.book_content_id ?? null
    }

    async getBookContentEntity(
        contentEntityId: string,
    ): Promise<BookContentEntityRow | null> {
        const { data, error } = await this.db
            .from('content_entities')
            .select('id, type, external_id, metadata')
            .eq('id', contentEntityId)
            .maybeSingle()

        if (error) {
            throw error
        }

        return (data as BookContentEntityRow | null) ?? null
    }

    async findBookByExternalId(params: {
        externalId: string
        excludeContentEntityId: string
    }): Promise<BookContentEntityRow | null> {
        const { data, error } = await this.db
            .from('content_entities')
            .select('id, type, external_id, metadata')
            .eq('type', 'book')
            .eq('external_id', params.externalId)
            .neq('id', params.excludeContentEntityId)
            .order('created_at', { ascending: true })
            .limit(1)

        if (error) {
            throw error
        }

        return (data?.[0] as BookContentEntityRow | undefined) ?? null
    }

    async uploadBookCover(params: {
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

    async updateBookExternalId(params: {
        contentEntityId: string
        externalId: string
    }): Promise<void> {
        const { error } = await this.db
            .from('content_entities')
            .update({ external_id: params.externalId })
            .eq('id', params.contentEntityId)

        if (error) {
            throw error
        }
    }

    async upsertBookIdentityAliases(
        aliases: readonly BookIdentityAliasInput[],
    ): Promise<void> {
        const rows = aliases
            .map((alias) => ({
                alias_key: alias.aliasKey.trim(),
                book_content_id: alias.bookContentId,
                alias_source: alias.aliasSource,
                confidence: alias.confidence ?? 'high',
                metadata: toCommonJson(alias.metadata ?? {}),
            }))
            .filter((alias) => alias.alias_key.length > 0)

        if (rows.length === 0) {
            return
        }

        const { error } = await this.db
            .from('book_identity_aliases')
            .upsert(rows, { onConflict: 'alias_key' })

        if (error) {
            throw error
        }
    }
}
