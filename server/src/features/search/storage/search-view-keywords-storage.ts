import type { CommonJson } from '@app/common/storage/database-client-types'
import { fetchWithInFilter } from '@app/common/features/search/in-filter'
import type { BackendDatabaseClient } from '../../../types/database'

const PAGE_SIZE = 1_000

export interface ViewExpressionLookupRow {
    id: string
    userId: string
    expression: unknown
}

function toRecord(value: unknown): Record<string, unknown> {
    return value != null && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {}
}

function normalizeIds(ids: readonly string[]): string[] {
    return [
        ...new Set(ids.map((id) => id.trim()).filter((id) => id.length > 0)),
    ]
}

/**
 * Persistence helpers for resolving saved views that contain keyword (`query`)
 * rules via Qdrant before handing scope filters to PostgreSQL search RPCs.
 */
export class SearchViewKeywordsStorage {
    constructor(private readonly db: BackendDatabaseClient) {}

    async listViewsByIds(
        viewIds: string[],
    ): Promise<ViewExpressionLookupRow[]> {
        const ids = normalizeIds(viewIds)
        if (ids.length === 0) return []
        const { data, error } = await this.db
            .from('views')
            .select('id, user_id, scope')
            .in('id', ids)
        if (error) throw error
        return (data ?? []).map((row) => ({
            id: row.id,
            userId: row.user_id,
            expression: toRecord(row.scope).expression,
        }))
    }

    async listAccessibleSharedViewIds(params: {
        userId: string
        viewIds: string[]
    }): Promise<Set<string>> {
        const ids = normalizeIds(params.viewIds)
        if (ids.length === 0) return new Set()

        const { data: resources, error: resourceError } = await this.db
            .from('shared_resources')
            .select('id, view_id')
            .eq('resource_type', 'view')
            .in('view_id', ids)
        if (resourceError) throw resourceError

        const viewIdByResourceId = new Map<string, string>()
        for (const row of resources ?? []) {
            if (row.id && row.view_id) {
                viewIdByResourceId.set(row.id, row.view_id)
            }
        }
        const resourceIds = [...viewIdByResourceId.keys()]
        if (resourceIds.length === 0) return new Set()

        const { data: grants, error: grantError } = await this.db
            .from('shared_resource_grants')
            .select('shared_resource_id')
            .in('shared_resource_id', resourceIds)
            .eq('grantee_user_id', params.userId)
            .is('revoked_at', null)
        if (grantError) throw grantError

        const accessible = new Set<string>()
        for (const grant of grants ?? []) {
            const viewId = viewIdByResourceId.get(grant.shared_resource_id)
            if (viewId) accessible.add(viewId)
        }
        return accessible
    }

    async listViewWriterUserIds(viewId: string): Promise<string[]> {
        const { data: resources, error: resourceError } = await this.db
            .from('shared_resources')
            .select('id')
            .eq('resource_type', 'view')
            .eq('view_id', viewId)
        if (resourceError) throw resourceError

        const resourceIds = (resources ?? [])
            .map((row) => row.id)
            .filter((id): id is string => typeof id === 'string')
        if (resourceIds.length === 0) return []

        const { data: grants, error: grantError } = await this.db
            .from('shared_resource_grants')
            .select('grantee_user_id')
            .in('shared_resource_id', resourceIds)
            .eq('role', 'writer')
            .is('revoked_at', null)
        if (grantError) throw grantError

        return normalizeIds(
            (grants ?? [])
                .map((row) => row.grantee_user_id)
                .filter((id): id is string => typeof id === 'string'),
        )
    }

    async listUserLibraryContentIds(userId: string): Promise<string[]> {
        const ids: string[] = []
        let offset = 0
        while (true) {
            const { data, error } = await this.db
                .from('user_content_entities')
                .select('content_id')
                .eq('user_id', userId)
                .order('id', { ascending: true })
                .range(offset, offset + PAGE_SIZE - 1)
            if (error) throw error
            const rows = data ?? []
            for (const row of rows) {
                if (typeof row.content_id === 'string') {
                    ids.push(row.content_id)
                }
            }
            if (rows.length < PAGE_SIZE) break
            offset += PAGE_SIZE
        }
        return normalizeIds(ids)
    }

    async listContentIdsByPositiveTagIds(tagIds: string[]): Promise<string[]> {
        const ids = normalizeIds(tagIds)
        if (ids.length === 0) return []
        const rows = await fetchWithInFilter({
            ids,
            fetchByIds: async (batch) => {
                const matches: Array<{ content_entity_id: string }> = []
                for (let offset = 0; ; offset += PAGE_SIZE) {
                    const { data, error } = await this.db
                        .from('user_content_entity_tags')
                        .select('content_entity_id')
                        .in('tag_id', batch)
                        .order('id', { ascending: true })
                        .range(offset, offset + PAGE_SIZE - 1)
                    if (error) throw error
                    const page = data ?? []
                    matches.push(...page)
                    if (page.length < PAGE_SIZE) break
                }
                return matches
            },
        })
        return normalizeIds(
            rows
                .map((row) => row.content_entity_id)
                .filter((id): id is string => typeof id === 'string'),
        )
    }

    async isContentEntityInLibrary(params: {
        userId: string
        contentEntityId: string
    }): Promise<boolean> {
        const { data: libraryRow, error: libraryError } = await this.db
            .from('user_content_entities')
            .select('content_id')
            .eq('user_id', params.userId)
            .eq('content_id', params.contentEntityId)
            .maybeSingle()
        if (libraryError) throw libraryError
        return Boolean(libraryRow?.content_id)
    }

    async hasAnyContentEntityTag(params: {
        contentEntityId: string
        tagIds: string[]
    }): Promise<boolean> {
        const tagIds = normalizeIds(params.tagIds)
        if (tagIds.length === 0) return false
        const { data: tagRows, error: tagError } = await this.db
            .from('user_content_entity_tags')
            .select('content_entity_id')
            .eq('content_entity_id', params.contentEntityId)
            .in('tag_id', tagIds)
            .limit(1)
        if (tagError) throw tagError
        return (tagRows ?? []).length > 0
    }

    async evaluateViewExpressionContentIds(params: {
        expression: unknown
        viewOwnerId: string
        tagUserIds: string[]
        universeContentIds: string[]
    }): Promise<string[]> {
        if (params.universeContentIds.length === 0) return []
        const { data, error } = await this.db.rpc(
            'memex_search_view_expression_content_ids',
            {
                p_expression: params.expression as CommonJson,
                p_view_owner_id: params.viewOwnerId,
                p_tag_user_ids: normalizeIds(params.tagUserIds),
                p_universe_content_ids: params.universeContentIds,
            },
        )
        if (error) throw error
        return normalizeIds(
            (data ?? [])
                .map((row) => row.content_id)
                .filter((id): id is string => typeof id === 'string'),
        )
    }
}
