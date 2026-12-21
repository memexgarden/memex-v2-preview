import {
    normalizeNamedEntityText,
    type NamedEntityFilterCursor,
    type NamedEntityFilterOption,
    type NamedEntityFilterOptionsPage,
    type NamedEntityKind,
} from '@app/common/features/named-entities/types'
import type { NamedEntitiesStorageInterface } from '../storage/named-entities-storage'
import type { QdrantNamedEntitiesStorageInterface } from '../storage/qdrant-named-entities-storage'

const VALID_KINDS = new Set<NamedEntityKind>([
    'person',
    'organization',
    'location',
    'product',
    'event',
    'work',
    'other',
])

const DEFAULT_LIMIT = 50
const MAX_LIMIT = 100

export interface SearchNamedEntityFilterOptionsParams {
    userId: string
    query?: string
    limit?: number
    cursor?: NamedEntityFilterCursor
}

export class SearchNamedEntityFilterOptionsLogic {
    constructor(
        private readonly deps: {
            namedEntities: Pick<
                NamedEntitiesStorageInterface,
                'getUserNamedEntityIds' | 'getFilterOptions'
            >
            qdrantNamedEntities?: Pick<
                QdrantNamedEntitiesStorageInterface,
                'matchFilterQuery'
            >
        },
    ) {}

    async execute(
        params: SearchNamedEntityFilterOptionsParams,
    ): Promise<NamedEntityFilterOptionsPage> {
        const normalizedQuery =
            typeof params.query === 'string'
                ? normalizeNamedEntityText(params.query)
                : ''
        if (normalizedQuery.length > 0 && normalizedQuery.length < 2) {
            return { options: [], hasMore: false }
        }

        const requestedLimit =
            typeof params.limit === 'number' && Number.isFinite(params.limit)
                ? Math.trunc(params.limit)
                : DEFAULT_LIMIT
        const limit = Math.min(MAX_LIMIT, Math.max(1, requestedLimit))

        let matchedEntityIds: string[] | null = null
        if (normalizedQuery.length > 0) {
            if (!this.deps.qdrantNamedEntities) {
                throw new Error(
                    'Qdrant named-entity search is required when QDRANT_URL is configured',
                )
            }
            const userEntityIds =
                await this.deps.namedEntities.getUserNamedEntityIds(
                    params.userId,
                )
            if (userEntityIds.length === 0) {
                return { options: [], hasMore: false }
            }
            matchedEntityIds =
                await this.deps.qdrantNamedEntities.matchFilterQuery({
                    query: normalizedQuery,
                    permittedEntityIds: userEntityIds,
                })
            if (matchedEntityIds.length === 0) {
                return { options: [], hasMore: false }
            }
        }

        const rows = await this.deps.namedEntities.getFilterOptions({
            userId: params.userId,
            limit: limit + 1,
            namedEntityIds: matchedEntityIds,
            cursor: params.cursor ?? null,
        })

        const options: NamedEntityFilterOption[] = rows
            .slice(0, limit)
            .map((row) => ({
                id: row.id,
                canonicalName: row.name,
                normalizedName: row.normalized_name,
                kind: VALID_KINDS.has(row.kind as NamedEntityKind)
                    ? (row.kind as NamedEntityKind)
                    : 'other',
                description: row.description ?? undefined,
                associationCount: Number(row.association_count),
            }))

        const lastOption = options.at(-1)
        return {
            options,
            hasMore: rows.length > limit,
            nextCursor: lastOption
                ? {
                      associationCount: lastOption.associationCount,
                      namedEntityId: lastOption.id,
                  }
                : undefined,
        }
    }
}
