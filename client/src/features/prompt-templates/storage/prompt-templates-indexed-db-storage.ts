import type { CommonJson } from '@app/common/storage/database-client-types'
import {
    asPromptTemplate,
    DEFAULT_PROMPT_TEMPLATE_COLLECTION_ID,
    type PromptTemplateStorageRow,
} from '@app/common/features/prompt-templates/storage'
import type {
    PromptTemplate,
    PromptTemplateCollectionId,
} from '@app/common/features/prompt-templates/storage/types'
import { IndexedDbAdapter } from '@/features/indexed-db/storage'

const DB_NAME = 'memex-prompt-templates'
const DB_VERSION = 1
const TEMPLATE_STORE = 'user_prompt_templates'
const METADATA_STORE = 'metadata'
const USER_UPDATED_AT_INDEX = 'user_id_updated_at'
const USER_ID_INDEX = 'user_id'

interface PromptTemplateMirrorRow {
    id: string
    user_id: string
    data: CommonJson
    created_at: number
    updated_at: number
    deleted_at: number | null
}

interface PromptTemplateMirrorMetadata {
    key: string
    value: unknown
}

type PromptTemplatesMirrorAdapter = Pick<
    IndexedDbAdapter,
    'getAllFromIndex' | 'putMany' | 'put' | 'isUnavailableError'
>

type PromptTemplatesIndexedDbStorageInput =
    | IDBFactory
    | { indexedDBFactory: IDBFactory }
    | { getIndexedDBFactory: () => IDBFactory | undefined }
    | { adapter: PromptTemplatesMirrorAdapter }

export class PromptTemplatesIndexedDbStorage {
    private readonly adapter: PromptTemplatesMirrorAdapter

    constructor(input: PromptTemplatesIndexedDbStorageInput) {
        if ('adapter' in input) {
            this.adapter = input.adapter
            return
        }

        const getIndexedDBFactory =
            'getIndexedDBFactory' in input
                ? input.getIndexedDBFactory
                : () =>
                      'indexedDBFactory' in input
                          ? input.indexedDBFactory
                          : input

        this.adapter = new IndexedDbAdapter({
            dbName: DB_NAME,
            version: DB_VERSION,
            getIndexedDBFactory,
            stores: [
                {
                    name: TEMPLATE_STORE,
                    keyPath: 'id',
                    indexes: [
                        {
                            name: USER_ID_INDEX,
                            keyPath: 'user_id',
                        },
                        {
                            name: 'updated_at',
                            keyPath: 'updated_at',
                        },
                        {
                            name: USER_UPDATED_AT_INDEX,
                            keyPath: ['user_id', 'updated_at'],
                        },
                    ],
                },
                {
                    name: METADATA_STORE,
                    keyPath: 'key',
                },
            ],
        })
    }

    private isUnavailableError(error: unknown): boolean {
        return this.adapter.isUnavailableError(error)
    }

    private toMirrorRow(
        row: PromptTemplateStorageRow,
    ): PromptTemplateMirrorRow {
        return {
            id: row.id,
            user_id: row.user_id,
            data: row.data,
            created_at: this.toTimestamp(row.created_at),
            updated_at: this.toTimestamp(row.updated_at),
            deleted_at:
                row.deleted_at == null
                    ? null
                    : this.toTimestamp(row.deleted_at),
        }
    }

    private toTimestamp(value: string | number): number {
        return typeof value === 'number' ? value : new Date(value).getTime()
    }

    private getRowCollectionId(row: Pick<PromptTemplateMirrorRow, 'data'>) {
        return asPromptTemplate(row.data).collectionId
    }

    async getPromptTemplates(
        userId: string,
        options?: { collectionId?: PromptTemplateCollectionId },
    ): Promise<PromptTemplate[]> {
        try {
            const collectionId =
                options?.collectionId ?? DEFAULT_PROMPT_TEMPLATE_COLLECTION_ID
            const rows = await this.getRowsForUser(userId)
            return rows
                .filter(
                    (row) =>
                        row.deleted_at == null &&
                        this.getRowCollectionId(row) === collectionId,
                )
                .map((row) => asPromptTemplate(row.data, row))
        } catch (error) {
            if (!this.isUnavailableError(error)) {
                console.error('Failed to read prompt template cache:', error)
            }
            return []
        }
    }

    async getRowsForUser(userId: string): Promise<PromptTemplateMirrorRow[]> {
        try {
            return await this.adapter.getAllFromIndex<PromptTemplateMirrorRow>({
                storeName: TEMPLATE_STORE,
                indexName: USER_ID_INDEX,
                query: userId,
            })
        } catch (error) {
            if (!this.isUnavailableError(error)) {
                console.error('Failed to read prompt template rows:', error)
            }
            return []
        }
    }

    async getMaxUpdatedAt(userId: string): Promise<number> {
        const rows = await this.getRowsForUser(userId)
        return rows.reduce(
            (maxUpdatedAt, row) => Math.max(maxUpdatedAt, row.updated_at),
            0,
        )
    }

    async putRows(rows: PromptTemplateStorageRow[]): Promise<void> {
        try {
            await this.adapter.putMany(
                TEMPLATE_STORE,
                rows.map((row) => this.toMirrorRow(row)),
            )
        } catch (error) {
            if (!this.isUnavailableError(error)) {
                console.error('Failed to write prompt template cache:', error)
            }
        }
    }

    async setMetadata(key: string, value: unknown): Promise<void> {
        try {
            await this.adapter.put<PromptTemplateMirrorMetadata>(
                METADATA_STORE,
                {
                    key,
                    value,
                },
            )
        } catch (error) {
            if (!this.isUnavailableError(error)) {
                console.error(
                    'Failed to write prompt template metadata:',
                    error,
                )
            }
        }
    }
}
