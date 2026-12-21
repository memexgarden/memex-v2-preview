import type { CommonJson } from '@app/common/storage/database-client-types'
import type { TagEntity } from '@app/common/features/page-interactions/types'
import type {
    ViewAiFilterDefinition,
    ViewEntity,
    ViewScopeV1,
} from '@app/common/features/views/types'
import type { BackendDatabaseClient } from '~/types/database'
import { getSpecialTagTypeFromTag } from '@app/common/features/page-interactions/constants'

export type ViewRow =
    import('@app/common/storage/database.types').Database['public']['Tables']['views']['Row']
type SharedResourceRow =
    import('@app/common/storage/database.types').Database['public']['Tables']['shared_resources']['Row']
type SharedResourceGrantRow =
    import('@app/common/storage/database.types').Database['public']['Tables']['shared_resource_grants']['Row']

const VIEW_QUERY_CHUNK_SIZE = 500

function chunkArray<T>(items: readonly T[], size: number): T[][] {
    const chunks: T[][] = []
    for (let index = 0; index < items.length; index += size) {
        chunks.push(items.slice(index, index + size))
    }
    return chunks
}

export type ViewRelevanceClassification = {
    contentEntityId: string
    relevanceScore: 1 | 2 | 3 | 4 | 5 | null
    explanation: string
    classifiedAt: string
}

export class ViewsStorage {
    constructor(private readonly db: BackendDatabaseClient) {}

    async listCurrentRelevanceClassifications(params: {
        userId: string
        viewId: string
        aiFilterId: string
        revision: number
        contentEntityIds: string[]
    }): Promise<Map<string, ViewRelevanceClassification>> {
        const result = new Map<string, ViewRelevanceClassification>()
        for (const ids of chunkArray(
            [...new Set(params.contentEntityIds)],
            VIEW_QUERY_CHUNK_SIZE,
        )) {
            if (ids.length === 0) continue
            const { data, error } = await this.db
                .from('view_ai_filter_classifications')
                .select(
                    'content_entity_id, relevance_score, explanation, classified_at',
                )
                .eq('user_id', params.userId)
                .eq('view_id', params.viewId)
                .eq('ai_filter_id', params.aiFilterId)
                .eq('classification_revision', params.revision)
                .in('content_entity_id', ids)
            if (error) throw error
            for (const row of data ?? []) {
                const score = row.relevance_score
                result.set(row.content_entity_id, {
                    contentEntityId: row.content_entity_id,
                    relevanceScore:
                        score === 1 ||
                        score === 2 ||
                        score === 3 ||
                        score === 4 ||
                        score === 5
                            ? score
                            : null,
                    explanation: row.explanation,
                    classifiedAt: row.classified_at,
                })
            }
        }
        return result
    }

    private async getUserLibraryIdForContentEntity(params: {
        userId: string
        contentEntityId: string
    }): Promise<string | null> {
        const { data, error } = await this.db
            .from('user_content_entities')
            .select('id')
            .eq('user_id', params.userId)
            .eq('content_id', params.contentEntityId)
            .maybeSingle()

        if (error) throw error
        return data?.id ?? null
    }

    async createViewWithAi(params: {
        userId: string
        title: string
        description: string
        favicon: string
        editorScope: ViewScopeV1
        aiFilters: ViewAiFilterDefinition[]
    }): Promise<ViewRow> {
        const { data: viewId, error } = await this.db.rpc(
            'create_view_with_ai',
            {
                p_user_id: params.userId,
                p_title: params.title,
                p_description: params.description,
                p_favicon: params.favicon,
                p_editor_scope: viewScopeToJson(params.editorScope),
                p_ai_filters: toJson(params.aiFilters),
            },
        )

        if (error) throw error
        const view = await this.getViewById(viewId)
        if (!view) throw new Error('Created view was not found')
        return view
    }

    async updateViewWithAi(params: {
        viewId: string
        ownerUserId: string
        expectedRevision: number
        title?: string
        description?: string
        favicon?: string
        editorScope?: ViewScopeV1
        aiFilters?: ViewAiFilterDefinition[]
    }): Promise<ViewRow> {
        const { error } = await this.db.rpc('update_view_with_ai', {
            p_user_id: params.ownerUserId,
            p_view_id: params.viewId,
            p_expected_revision: params.expectedRevision,
            ...(params.title !== undefined ? { p_title: params.title } : {}),
            ...(params.description !== undefined
                ? { p_description: params.description }
                : {}),
            ...(params.favicon !== undefined
                ? { p_favicon: params.favicon }
                : {}),
            ...(params.editorScope
                ? { p_editor_scope: viewScopeToJson(params.editorScope) }
                : {}),
            ...(params.aiFilters
                ? { p_ai_filters: toJson(params.aiFilters) }
                : {}),
        })

        if (error) throw error
        const view = await this.getViewById(params.viewId)
        if (!view) throw new Error('Updated view was not found')
        return view
    }

    async deleteViewWithAi(params: {
        viewId: string
        ownerUserId: string
        expectedRevision?: number
    }): Promise<void> {
        const { error } = await this.db.rpc('delete_view_with_ai', {
            p_user_id: params.ownerUserId,
            p_view_id: params.viewId,
            ...(params.expectedRevision !== undefined
                ? { p_expected_revision: params.expectedRevision }
                : {}),
        })

        if (error) throw error
    }

    async getViewById(viewId: string): Promise<ViewRow | null> {
        const { data, error } = await this.db
            .from('views')
            .select('*')
            .eq('id', viewId)
            .maybeSingle()

        if (error) throw error
        return data
    }

    async listOwnedViews(userId: string): Promise<ViewRow[]> {
        const { data, error } = await this.db
            .from('views')
            .select('*')
            .eq('user_id', userId)
            .order('created_at', { ascending: false })

        if (error) throw error
        return data ?? []
    }

    async listOwnedAiFilterRuleIds(params: {
        userId: string
        viewId: string
    }): Promise<string[]> {
        const { data, error } = await this.db
            .from('view_ai_filter_artifacts')
            .select('auto_tagging_rule_id')
            .eq('user_id', params.userId)
            .eq('view_id', params.viewId)

        if (error) throw error
        return (data ?? []).map((row) => row.auto_tagging_rule_id)
    }

    async listAiFilterRuleIds(userId: string): Promise<Set<string>> {
        const { data, error } = await this.db
            .from('view_ai_filter_artifacts')
            .select('auto_tagging_rule_id')
            .eq('user_id', userId)

        if (error) throw error
        return new Set((data ?? []).map((row) => row.auto_tagging_rule_id))
    }

    async listAiFilterTagIds(userId: string): Promise<Set<string>> {
        const { data, error } = await this.db
            .from('view_ai_filter_artifacts')
            .select('tag_id')
            .eq('user_id', userId)

        if (error) throw error
        return new Set((data ?? []).map((row) => row.tag_id))
    }

    async listGrantedViewResources(userId: string): Promise<
        Array<{
            view: ViewRow
            sharedResource: SharedResourceRow
            grant: SharedResourceGrantRow
        }>
    > {
        const { data, error } = await this.db
            .from('shared_resource_grants')
            .select('*, shared_resources!inner(*, views!inner(*))')
            .eq('grantee_user_id', userId)
            .is('revoked_at', null)
            .eq('shared_resources.resource_type', 'view')
            .order('created_at', { ascending: false })

        if (error) throw error

        return (data ?? [])
            .map((row) => {
                const sharedResource = Array.isArray(row.shared_resources)
                    ? row.shared_resources[0]
                    : row.shared_resources
                if (!sharedResource) return null
                const view = Array.isArray(sharedResource.views)
                    ? sharedResource.views[0]
                    : sharedResource.views
                if (!view) return null
                const { shared_resources: _sharedResources, ...grant } = row
                const { views: _views, ...resource } = sharedResource
                return {
                    view: view as ViewRow,
                    sharedResource: resource as SharedResourceRow,
                    grant: grant as SharedResourceGrantRow,
                }
            })
            .filter(
                (
                    item,
                ): item is {
                    view: ViewRow
                    sharedResource: SharedResourceRow
                    grant: SharedResourceGrantRow
                } => item != null,
            )
    }

    async getSharedResourceForView(params: {
        viewId: string
        userId?: string
    }): Promise<SharedResourceRow | null> {
        let query = this.db
            .from('shared_resources')
            .select('*')
            .eq('resource_type', 'view')
            .eq('view_id', params.viewId)
            .limit(1)

        if (params.userId) {
            query = query.eq('owner_user_id', params.userId)
        }

        const { data, error } = await query.maybeSingle()

        if (error) throw error
        return data
    }

    async listSharedResourcesForViews(
        viewIds: string[],
    ): Promise<SharedResourceRow[]> {
        const normalizedViewIds = [
            ...new Set(
                viewIds
                    .map((viewId) => viewId.trim())
                    .filter((viewId) => viewId.length > 0),
            ),
        ]

        if (normalizedViewIds.length === 0) {
            return []
        }

        const { data, error } = await this.db
            .from('shared_resources')
            .select('*')
            .eq('resource_type', 'view')
            .in('view_id', normalizedViewIds)
            .order('created_at', { ascending: true })

        if (error) throw error
        return data ?? []
    }

    async getPublicSharedResourceByViewId(
        viewId: string,
    ): Promise<SharedResourceRow | null> {
        const { data, error } = await this.db
            .from('shared_resources')
            .select('*')
            .eq('resource_type', 'view')
            .eq('access_mode', 'public')
            .eq('view_id', viewId)
            .order('created_at', { ascending: true })
            .limit(1)

        if (error) throw error
        return data?.[0] ?? null
    }

    async getActiveGrantForView(params: {
        viewId: string
        userId: string
    }): Promise<SharedResourceGrantRow | null> {
        const { data, error } = await this.db
            .from('shared_resource_grants')
            .select('*, shared_resources!inner()')
            .eq('shared_resources.resource_type', 'view')
            .eq('shared_resources.view_id', params.viewId)
            .eq('grantee_user_id', params.userId)
            .is('revoked_at', null)
            .order('created_at', { ascending: false })
            .limit(1)

        if (error) throw error
        return data?.[0] ?? null
    }

    async listTagEntities(tagIds: string[]): Promise<TagEntity[]> {
        if (tagIds.length === 0) return []

        const { data, error } = await this.db
            .from('user_tags')
            .select('*')
            .in('id', [...new Set(tagIds)])

        if (error) throw error

        return (data ?? []).map((row) => ({
            id: row.id,
            name: row.name,
            user_id: row.user_id ?? undefined,
            created_at: new Date(row.created_at).getTime(),
            updated_at: new Date(row.updated_at).getTime(),
            special_type: getSpecialTagTypeFromTag(row) ?? undefined,
            hidden: row.hidden,
        }))
    }

    async addTagRelationships(params: {
        userId: string
        contentEntityId: string
        tagIds: string[]
    }): Promise<void> {
        if (params.tagIds.length === 0) return

        const userLibraryId = await this.getUserLibraryIdForContentEntity({
            userId: params.userId,
            contentEntityId: params.contentEntityId,
        })
        if (!userLibraryId) {
            throw new Error(
                `User library entry not found for content ${params.contentEntityId}`,
            )
        }

        const { error } = await this.db.from('user_content_entity_tags').upsert(
            params.tagIds.map((tagId) => ({
                user_library_id: userLibraryId,
                user_id: params.userId,
                content_entity_id: params.contentEntityId,
                tag_id: tagId,
            })),
            {
                onConflict: 'user_library_id,tag_id',
                ignoreDuplicates: true,
            },
        )

        if (error) throw error
    }

    async removeTagRelationships(params: {
        userId?: string
        contentEntityId: string
        tagIds: string[]
    }): Promise<void> {
        if (params.tagIds.length === 0) return

        let query = this.db
            .from('user_content_entity_tags')
            .delete()
            .eq('content_entity_id', params.contentEntityId)
            .in('tag_id', params.tagIds)

        if (params.userId) {
            query = query.eq('user_id', params.userId)
        }

        const { error } = await query

        if (error) throw error
    }

    async listUserLibraryContentEntityIds(userId: string): Promise<string[]> {
        return this.listLibraryContentEntityIdsByUserIds([userId])
    }

    async listLibraryContentEntityIdsByUserIds(
        userIds: string[],
    ): Promise<string[]> {
        const normalizedUserIds = [
            ...new Set(
                userIds
                    .map((userId) => userId.trim())
                    .filter((userId) => userId.length > 0),
            ),
        ]
        if (normalizedUserIds.length === 0) return []

        const { data, error } = await this.db
            .from('user_content_entities')
            .select('content_id')
            .in('user_id', normalizedUserIds)

        if (error) throw error
        return [...new Set((data ?? []).map((row) => row.content_id))]
    }

    async listContentEntityIdsByTag(params: {
        tagId: string
        userIds?: string[]
    }): Promise<string[]> {
        return this.listContentEntityIdsByTags({
            tagIds: [params.tagId],
            userIds: params.userIds,
            matchStrategy: 'OR',
        })
    }

    async listContentEntityIdsByTags(params: {
        tagIds: string[]
        userIds?: string[]
        matchStrategy?: 'OR' | 'AND'
    }): Promise<string[]> {
        const tagIds = [
            ...new Set(
                params.tagIds
                    .map((id) => id.trim())
                    .filter((id) => id.length > 0),
            ),
        ]
        const userIds = [
            ...new Set(
                (params.userIds ?? [])
                    .map((id) => id.trim())
                    .filter((id) => id.length > 0),
            ),
        ]
        if (tagIds.length === 0) return []

        const { data, error } = await this.db.rpc('get_content_ids_by_tags', {
            p_tag_ids: tagIds,
            p_user_ids: userIds.length > 0 ? userIds : undefined,
            p_match_strategy: params.matchStrategy ?? 'OR',
        })

        if (error) throw error
        return [...new Set((data ?? []).map((row) => row.content_id))]
    }
}

export function viewRowToEntity(row: ViewRow): ViewEntity {
    return {
        id: row.id,
        userId: row.user_id,
        title: row.title,
        description: row.description,
        favicon: row.favicon,
        scope: row.editor_scope as ViewScopeV1,
        aiFilters: row.ai_filters as unknown as ViewAiFilterDefinition[],
        revision: row.revision,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
    }
}

export function viewScopeToJson(scope: ViewScopeV1): CommonJson {
    return JSON.parse(JSON.stringify(scope)) as CommonJson
}

function toJson(value: unknown): CommonJson {
    return JSON.parse(JSON.stringify(value)) as CommonJson
}
