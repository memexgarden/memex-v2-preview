import type { BackendDatabaseClient } from '~/types/database'
import type {
    TablesInsert,
    TablesUpdate,
} from '@app/common/storage/database.types'
import type { TagEntity } from '@app/common/features/page-interactions/types'
import type {
    SharedResourceGrantRole,
    SharedResourceType,
} from '@app/common/features/sharing/types'
import { getSpecialTagTypeFromTag } from '@app/common/features/page-interactions/types'

type SharedResourceRow =
    import('@app/common/storage/database.types').Database['public']['Tables']['shared_resources']['Row']
type SharedResourceGrantRow =
    import('@app/common/storage/database.types').Database['public']['Tables']['shared_resource_grants']['Row']
type SharedResourceInviteRow =
    import('@app/common/storage/database.types').Database['public']['Tables']['shared_resource_invites']['Row']
type SharedResourceVisitRow =
    import('@app/common/storage/database.types').Database['public']['Tables']['shared_resource_visits']['Row']

export class SharingStorage {
    constructor(private readonly db: BackendDatabaseClient) {}

    async createSharedResource(
        row: TablesInsert<'shared_resources'>,
    ): Promise<SharedResourceRow> {
        const { data, error } = await this.db
            .from('shared_resources')
            .insert(row)
            .select('*')
            .single()

        if (error) {
            throw error
        }

        return data
    }

    async deleteSharedResource(id: string): Promise<void> {
        const { error } = await this.db
            .from('shared_resources')
            .delete()
            .eq('id', id)

        if (error) {
            throw error
        }
    }

    async getSharedResourceById(id: string): Promise<SharedResourceRow | null> {
        const { data, error } = await this.db
            .from('shared_resources')
            .select('*')
            .eq('id', id)
            .maybeSingle()

        if (error) {
            throw error
        }

        return data
    }

    async getSharedResourceByPublicTokenHash(
        publicTokenHash: string,
    ): Promise<SharedResourceRow | null> {
        const { data, error } = await this.db
            .from('shared_resources')
            .select('*')
            .eq('public_token_hash', publicTokenHash)
            .maybeSingle()

        if (error) {
            throw error
        }

        return data
    }

    async getPublicSharedLibraryEntryResourceByLibraryEntryId(
        libraryEntryId: string,
    ): Promise<SharedResourceRow | null> {
        const { data: libraryEntry, error: libraryEntryError } = await this.db
            .from('user_content_entities')
            .select('user_id, content_id')
            .eq('id', libraryEntryId)
            .maybeSingle()

        if (libraryEntryError) {
            throw libraryEntryError
        }
        if (!libraryEntry) {
            return null
        }

        const { data, error } = await this.db
            .from('shared_resources')
            .select('*')
            .eq('owner_user_id', libraryEntry.user_id)
            .eq('resource_type', 'library_entry')
            .eq('resource_id', libraryEntry.content_id)
            .in('access_mode', ['public_link', 'public_link_contribute'])
            .order('created_at', { ascending: false })
            .limit(1)

        if (error) {
            throw error
        }

        return data[0] ?? null
    }

    async createSharedResourceGrants(
        rows: TablesInsert<'shared_resource_grants'>[],
    ): Promise<void> {
        if (!rows.length) {
            return
        }

        const { error } = await this.db
            .from('shared_resource_grants')
            .insert(rows)

        if (error) {
            throw error
        }
    }

    async createSharedResourceInvite(
        row: TablesInsert<'shared_resource_invites'>,
    ): Promise<SharedResourceInviteRow> {
        const { data, error } = await this.db
            .from('shared_resource_invites')
            .insert(row)
            .select('*')
            .single()

        if (error) {
            throw error
        }

        return data
    }

    async getActiveSharedResourceInviteById(
        inviteId: string,
    ): Promise<SharedResourceInviteRow | null> {
        const { data, error } = await this.db
            .from('shared_resource_invites')
            .select('*')
            .eq('id', inviteId)
            .is('revoked_at', null)
            .maybeSingle()

        if (error) {
            throw error
        }

        return data
    }

    async listActiveSharedResourceInvitesForResource(
        sharedResourceId: string,
    ): Promise<SharedResourceInviteRow[]> {
        const { data, error } = await this.db
            .from('shared_resource_invites')
            .select('*')
            .eq('shared_resource_id', sharedResourceId)
            .is('revoked_at', null)
            .order('created_at', { ascending: true })

        if (error) {
            throw error
        }

        return data
    }

    async getActiveGrant(params: {
        sharedResourceId: string
        granteeUserId: string
    }): Promise<SharedResourceGrantRow | null> {
        const { data, error } = await this.db
            .from('shared_resource_grants')
            .select('*')
            .eq('shared_resource_id', params.sharedResourceId)
            .eq('grantee_user_id', params.granteeUserId)
            .is('revoked_at', null)
            .maybeSingle()

        if (error) {
            throw error
        }

        return data
    }

    async listGrantedLibraryEntryResourcesForContent(params: {
        granteeUserId: string
        contentId: string
    }): Promise<
        Array<{
            grant: SharedResourceGrantRow
            sharedResource: SharedResourceRow
        }>
    > {
        const { data, error } = await this.db
            .from('shared_resource_grants')
            .select('*, shared_resources!inner(*)')
            .eq('grantee_user_id', params.granteeUserId)
            .is('revoked_at', null)
            .eq('shared_resources.resource_type', 'library_entry')
            .eq('shared_resources.resource_id', params.contentId)
            .order('created_at', { ascending: false })

        if (error) {
            throw error
        }

        return (data ?? [])
            .map((row) => {
                const sharedResource = Array.isArray(row.shared_resources)
                    ? row.shared_resources[0]
                    : row.shared_resources

                if (!sharedResource) {
                    return null
                }

                const { shared_resources: _sharedResources, ...grant } = row
                return {
                    grant: grant as SharedResourceGrantRow,
                    sharedResource: sharedResource as SharedResourceRow,
                }
            })
            .filter(
                (
                    item,
                ): item is {
                    grant: SharedResourceGrantRow
                    sharedResource: SharedResourceRow
                } => item != null,
            )
    }

    async listGrantedLibraryEntryResourcesForExternalId(params: {
        granteeUserId: string
        externalId: string
    }): Promise<
        Array<{
            grant: SharedResourceGrantRow
            sharedResource: SharedResourceRow
        }>
    > {
        const { data, error } = await this.db
            .from('shared_resources')
            .select('*, shared_resource_grants!inner(*)')
            .eq('resource_type', 'library_entry')
            .eq('external_id', params.externalId)
            .eq('shared_resource_grants.grantee_user_id', params.granteeUserId)
            .is('shared_resource_grants.revoked_at', null)
            .in('shared_resource_grants.role', ['viewer', 'writer'])

        if (error) {
            throw error
        }

        return (data ?? [])
            .map((row) => {
                const grants = Array.isArray(row.shared_resource_grants)
                    ? row.shared_resource_grants
                    : [row.shared_resource_grants]
                const grant = grants.find(
                    (candidate): candidate is SharedResourceGrantRow =>
                        candidate != null,
                )

                if (!grant) {
                    return null
                }

                const {
                    shared_resource_grants: _sharedResourceGrants,
                    ...sharedResource
                } = row

                return {
                    grant,
                    sharedResource: sharedResource as SharedResourceRow,
                }
            })
            .filter(
                (
                    item,
                ): item is {
                    grant: SharedResourceGrantRow
                    sharedResource: SharedResourceRow
                } => item != null,
            )
            .sort(
                (left, right) =>
                    Date.parse(right.grant.created_at) -
                    Date.parse(left.grant.created_at),
            )
    }

    async listOwnedLibraryEntryResourcesForContent(params: {
        ownerUserId: string
        contentId: string
    }): Promise<SharedResourceRow[]> {
        const { data, error } = await this.db
            .from('shared_resources')
            .select('*')
            .eq('owner_user_id', params.ownerUserId)
            .eq('resource_type', 'library_entry')
            .eq('resource_id', params.contentId)
            .order('created_at', { ascending: false })

        if (error) {
            throw error
        }

        return data ?? []
    }

    async listOwnedLibraryEntryResourcesForExternalId(params: {
        ownerUserId: string
        externalId: string
    }): Promise<SharedResourceRow[]> {
        const { data, error } = await this.db
            .from('shared_resources')
            .select('*')
            .eq('owner_user_id', params.ownerUserId)
            .eq('resource_type', 'library_entry')
            .eq('external_id', params.externalId)
            .order('created_at', { ascending: false })

        if (error) {
            throw error
        }

        return data ?? []
    }

    async listOwnedViewResources(params: {
        ownerUserId: string
    }): Promise<SharedResourceRow[]> {
        const { data, error } = await this.db
            .from('shared_resources')
            .select('*')
            .eq('owner_user_id', params.ownerUserId)
            .eq('resource_type', 'view')
            .order('created_at', { ascending: false })

        if (error) {
            throw error
        }

        return data ?? []
    }

    async listGrantedViewResources(params: { granteeUserId: string }): Promise<
        Array<{
            grant: SharedResourceGrantRow
            sharedResource: SharedResourceRow
        }>
    > {
        const { data, error } = await this.db
            .from('shared_resources')
            .select('*, shared_resource_grants!inner(*)')
            .eq('resource_type', 'view')
            .eq('shared_resource_grants.grantee_user_id', params.granteeUserId)
            .is('shared_resource_grants.revoked_at', null)
            .in('shared_resource_grants.role', ['viewer', 'writer'])

        if (error) {
            throw error
        }

        return (data ?? [])
            .map((row) => {
                const grants = Array.isArray(row.shared_resource_grants)
                    ? row.shared_resource_grants
                    : [row.shared_resource_grants]
                const grant = grants.find(
                    (candidate): candidate is SharedResourceGrantRow =>
                        candidate != null,
                )

                if (!grant) {
                    return null
                }

                const {
                    shared_resource_grants: _sharedResourceGrants,
                    ...sharedResource
                } = row

                return {
                    grant,
                    sharedResource: sharedResource as SharedResourceRow,
                }
            })
            .filter(
                (
                    item,
                ): item is {
                    grant: SharedResourceGrantRow
                    sharedResource: SharedResourceRow
                } => item != null,
            )
            .sort(
                (left, right) =>
                    Date.parse(right.grant.created_at) -
                    Date.parse(left.grant.created_at),
            )
    }

    async getContentEntityExternalId(
        contentId: string,
    ): Promise<string | null> {
        const { data, error } = await this.db
            .from('content_entities')
            .select('external_id')
            .eq('id', contentId)
            .maybeSingle()

        if (error) {
            throw error
        }

        return data?.external_id?.trim() || null
    }

    async getSharedResourceGrant(params: {
        sharedResourceId: string
        granteeUserId: string
    }): Promise<SharedResourceGrantRow | null> {
        const { data, error } = await this.db
            .from('shared_resource_grants')
            .select('*')
            .eq('shared_resource_id', params.sharedResourceId)
            .eq('grantee_user_id', params.granteeUserId)
            .maybeSingle()

        if (error) {
            throw error
        }

        return data
    }

    async createSharedResourceGrantIfAbsent(params: {
        sharedResourceId: string
        granteeUserId: string
        role: TablesInsert<'shared_resource_grants'>['role']
    }): Promise<void> {
        const { error } = await this.db.from('shared_resource_grants').upsert(
            {
                shared_resource_id: params.sharedResourceId,
                grantee_user_id: params.granteeUserId,
                role: params.role,
                revoked_at: null,
            },
            {
                onConflict: 'shared_resource_id,grantee_user_id',
            },
        )

        if (error) {
            throw error
        }
    }

    async createSharedResourceGrant(params: {
        sharedResourceId: string
        granteeUserId: string
        role: TablesInsert<'shared_resource_grants'>['role']
    }): Promise<SharedResourceGrantRow> {
        const { data, error } = await this.db
            .from('shared_resource_grants')
            .insert({
                shared_resource_id: params.sharedResourceId,
                grantee_user_id: params.granteeUserId,
                role: params.role,
            })
            .select('*')
            .single()

        if (error) {
            throw error
        }

        return data
    }

    async promoteActiveSharedResourceGrant(params: {
        sharedResourceId: string
        granteeUserId: string
    }): Promise<void> {
        const { error } = await this.db
            .from('shared_resource_grants')
            .update({ role: 'writer' })
            .eq('shared_resource_id', params.sharedResourceId)
            .eq('grantee_user_id', params.granteeUserId)
            .eq('role', 'viewer')
            .is('revoked_at', null)

        if (error) {
            throw error
        }
    }

    async createSharedResourceGrantIfMissing(params: {
        sharedResourceId: string
        granteeUserId: string
        role: TablesInsert<'shared_resource_grants'>['role']
    }): Promise<void> {
        const { error } = await this.db.from('shared_resource_grants').upsert(
            {
                shared_resource_id: params.sharedResourceId,
                grantee_user_id: params.granteeUserId,
                role: params.role,
            },
            {
                onConflict: 'shared_resource_id,grantee_user_id',
                ignoreDuplicates: true,
            },
        )

        if (error) {
            throw error
        }
    }

    async markSharedResourceInviteAccepted(params: {
        inviteId: string
        acceptedByUserId: string
    }): Promise<void> {
        const { error } = await this.db
            .from('shared_resource_invites')
            .update({
                accepted_by_user_id: params.acceptedByUserId,
                accepted_at: new Date().toISOString(),
            })
            .eq('id', params.inviteId)

        if (error) {
            throw error
        }
    }

    async listSharedResources(): Promise<SharedResourceRow[]> {
        const { data, error } = await this.db
            .from('shared_resources')
            .select('*')
            .order('created_at', { ascending: true })

        if (error) {
            throw error
        }

        return data
    }

    async listOwnedPublicSharedResources(params: {
        ownerUserId: string
        resourceType?: SharedResourceType
        includeGranted?: boolean
    }): Promise<SharedResourceRow[]> {
        const accessModes = params.includeGranted
            ? (['granted', 'public_link', 'public_link_contribute'] as const)
            : (['public_link', 'public_link_contribute'] as const)
        let query = this.db
            .from('shared_resources')
            .select('*')
            .eq('owner_user_id', params.ownerUserId)
            .in('access_mode', accessModes)
            .order('created_at', { ascending: false })

        if (params.resourceType != null) {
            query = query.eq('resource_type', params.resourceType)
        }

        const { data, error } = await query

        if (error) {
            throw error
        }

        return data
    }

    async getShareableContentEntityById(params: {
        ownerUserId: string
        contentEntityId: string
    }): Promise<{
        id: string
        content_type: string
        external_id: string | null
    } | null> {
        const { data: contentEntity, error: contentEntityError } = await this.db
            .from('content_entities')
            .select('id, type, external_id, user_id')
            .eq('id', params.contentEntityId)
            .maybeSingle()

        if (contentEntityError) {
            throw contentEntityError
        }

        if (!contentEntity) {
            return null
        }

        if (
            contentEntity.user_id != null &&
            contentEntity.user_id !== params.ownerUserId
        ) {
            return null
        }

        return {
            id: contentEntity.id,
            content_type: contentEntity.type,
            external_id: contentEntity.external_id ?? null,
        }
    }

    async getUserLibraryEntryIdForContentId(params: {
        userId: string
        contentEntityId: string
    }): Promise<string | null> {
        const { data, error } = await this.db
            .from('user_content_entities')
            .select('id')
            .eq('user_id', params.userId)
            .eq('content_id', params.contentEntityId)
            .maybeSingle()

        if (error) {
            throw error
        }

        return data?.id ?? null
    }

    async getPublicAnnotationById(contentEntityId: string): Promise<{
        id: string
        content_type: 'annotation'
        owner_user_id: string
    } | null> {
        const { data, error } = await this.db
            .from('content_entities')
            .select('id, type, user_id, metadata')
            .eq('id', contentEntityId)
            .maybeSingle()

        if (error) {
            throw error
        }

        const metadata =
            data?.metadata != null &&
            typeof data.metadata === 'object' &&
            !Array.isArray(data.metadata)
                ? (data.metadata as Record<string, unknown>)
                : null

        if (
            !data ||
            data.type !== 'annotation' ||
            metadata?.private === true ||
            !data.user_id
        ) {
            return null
        }

        return {
            id: data.id,
            content_type: 'annotation',
            owner_user_id: data.user_id,
        }
    }

    async getOwnedPublicSharedLibraryEntryResourceByContentId(params: {
        ownerUserId: string
        contentEntityId: string
    }): Promise<SharedResourceRow | null> {
        const { data, error } = await this.db
            .from('shared_resources')
            .select('*')
            .eq('owner_user_id', params.ownerUserId)
            .eq('resource_type', 'library_entry')
            .eq('resource_id', params.contentEntityId)
            .in('access_mode', [
                'granted',
                'public_link',
                'public_link_contribute',
            ])
            .order('created_at', { ascending: false })
            .limit(1)

        if (error) {
            throw error
        }

        return data[0] ?? null
    }

    async getContentEntityReferenceContentIds(params: {
        contentEntityId: string
    }): Promise<string[]> {
        const { data: relationshipRows, error: relationshipError } =
            await this.db
                .from('content_entities_relationships')
                .select('target_id')
                .eq('source_id', params.contentEntityId)

        if (relationshipError) {
            throw relationshipError
        }

        const targetIds = Array.from(
            new Set(
                (relationshipRows ?? [])
                    .map((row) => row.target_id)
                    .filter((value): value is string => value.length > 0),
            ),
        )
        const privateAnnotationIds = new Set(
            await this.listPrivateAnnotationIds(targetIds),
        )

        return targetIds.filter((id) => !privateAnnotationIds.has(id))
    }

    async listPrivateAnnotationIds(
        contentEntityIds: string[],
    ): Promise<string[]> {
        if (!contentEntityIds.length) {
            return []
        }

        const { data, error } = await this.db
            .from('content_entities')
            .select('id')
            .in('id', contentEntityIds)
            .eq('type', 'annotation')
            .eq('metadata->>private', 'true')

        if (error) {
            throw error
        }

        return (data ?? []).map((row) => row.id)
    }

    async listSharedResourcesByIds(
        ids: string[],
    ): Promise<SharedResourceRow[]> {
        if (!ids.length) {
            return []
        }

        const { data, error } = await this.db
            .from('shared_resources')
            .select('*')
            .in('id', ids)

        if (error) {
            throw error
        }

        return data
    }

    async listSharedResourceGrants(): Promise<SharedResourceGrantRow[]> {
        const { data, error } = await this.db
            .from('shared_resource_grants')
            .select('*')
            .order('created_at', { ascending: true })

        if (error) {
            throw error
        }

        return data
    }

    async listActiveWriterGrantsForResource(
        sharedResourceId: string,
    ): Promise<SharedResourceGrantRow[]> {
        const { data, error } = await this.db
            .from('shared_resource_grants')
            .select('*')
            .eq('shared_resource_id', sharedResourceId)
            .eq('role', 'writer')
            .is('revoked_at', null)
            .order('created_at', { ascending: true })

        if (error) {
            throw error
        }

        return data
    }

    async listActiveWriterGrantsForResources(
        sharedResourceIds: string[],
    ): Promise<SharedResourceGrantRow[]> {
        const ids = [
            ...new Set(
                sharedResourceIds
                    .map((id) => id.trim())
                    .filter((id) => id.length > 0),
            ),
        ]

        if (ids.length === 0) {
            return []
        }

        const { data, error } = await this.db
            .from('shared_resource_grants')
            .select('*')
            .in('shared_resource_id', ids)
            .eq('role', 'writer')
            .is('revoked_at', null)
            .order('created_at', { ascending: true })

        if (error) {
            throw error
        }

        return data
    }

    async listActiveGrantsForResources(
        sharedResourceIds: string[],
    ): Promise<SharedResourceGrantRow[]> {
        const ids = [
            ...new Set(
                sharedResourceIds
                    .map((id) => id.trim())
                    .filter((id) => id.length > 0),
            ),
        ]

        if (ids.length === 0) {
            return []
        }

        const { data, error } = await this.db
            .from('shared_resource_grants')
            .select('*')
            .in('shared_resource_id', ids)
            .is('revoked_at', null)
            .order('created_at', { ascending: true })

        if (error) {
            throw error
        }

        return data
    }

    async listActiveGrantsForResource(
        sharedResourceId: string,
    ): Promise<SharedResourceGrantRow[]> {
        const { data, error } = await this.db
            .from('shared_resource_grants')
            .select('*')
            .eq('shared_resource_id', sharedResourceId)
            .is('revoked_at', null)
            .order('created_at', { ascending: true })

        if (error) {
            throw error
        }

        return data
    }

    async updateOwnedPublicLibraryEntryAccessMode(params: {
        sharedResourceId: string
        ownerUserId: string
        accessMode: 'granted' | 'public_link' | 'public_link_contribute'
    }): Promise<SharedResourceRow | null> {
        const { data, error } = await this.db
            .from('shared_resources')
            .update({ access_mode: params.accessMode })
            .eq('id', params.sharedResourceId)
            .eq('owner_user_id', params.ownerUserId)
            .eq('resource_type', 'library_entry')
            .in('access_mode', [
                'granted',
                'public_link',
                'public_link_contribute',
            ])
            .select('*')
            .maybeSingle()

        if (error) {
            throw error
        }

        return data
    }

    async revokeOwnedSharedResourceGrant(params: {
        sharedResourceId: string
        ownerUserId: string
        granteeUserId: string
    }): Promise<boolean> {
        const sharedResource = await this.getSharedResourceById(
            params.sharedResourceId,
        )
        if (
            !sharedResource ||
            sharedResource.owner_user_id !== params.ownerUserId
        ) {
            return false
        }

        const { data, error } = await this.db
            .from('shared_resource_grants')
            .update({ revoked_at: new Date().toISOString() })
            .eq('shared_resource_id', params.sharedResourceId)
            .eq('grantee_user_id', params.granteeUserId)
            .is('revoked_at', null)
            .select('id')

        if (error) {
            throw error
        }

        return (data?.length ?? 0) > 0
    }

    async getActiveGrantForLibraryEntryResource(params: {
        sharedResourceId: string
        granteeUserId: string
        contentId: string
        roles?: SharedResourceGrantRole[]
    }): Promise<{
        grant: SharedResourceGrantRow
        sharedResource: SharedResourceRow & {
            resource_type: 'library_entry'
            resource_id: string
        }
    } | null> {
        const { data, error } = await this.db
            .from('shared_resource_grants')
            .select('*, shared_resources!inner(*)')
            .eq('shared_resource_id', params.sharedResourceId)
            .eq('grantee_user_id', params.granteeUserId)
            .is('revoked_at', null)
            .eq('shared_resources.resource_type', 'library_entry')
            .eq('shared_resources.resource_id', params.contentId)
            .maybeSingle()

        if (error) {
            throw error
        }

        if (!data) {
            return null
        }

        if (params.roles != null && !params.roles.includes(data.role)) {
            return null
        }

        const sharedResource = Array.isArray(data.shared_resources)
            ? data.shared_resources[0]
            : data.shared_resources
        if (
            !sharedResource ||
            sharedResource.resource_type !== 'library_entry' ||
            typeof sharedResource.resource_id !== 'string'
        ) {
            return null
        }

        const { shared_resources: _sharedResources, ...grant } = data
        return {
            grant: grant as SharedResourceGrantRow,
            sharedResource: sharedResource as SharedResourceRow & {
                resource_type: 'library_entry'
                resource_id: string
            },
        }
    }

    async getSharedResourceVisit(params: {
        userId: string
        sharedResourceId: string
    }): Promise<SharedResourceVisitRow | null> {
        const { data, error } = await this.db
            .from('shared_resource_visits')
            .select('*')
            .eq('user_id', params.userId)
            .eq('shared_resource_id', params.sharedResourceId)
            .maybeSingle()

        if (error) {
            throw error
        }

        return data
    }

    async recordSharedResourceVisit(params: {
        userId: string
        sharedResourceId: string
    }): Promise<void> {
        const existingVisit = await this.getSharedResourceVisit(params)

        if (existingVisit == null) {
            const { error } = await this.db
                .from('shared_resource_visits')
                .insert({
                    user_id: params.userId,
                    shared_resource_id: params.sharedResourceId,
                    view_count: 1,
                })

            if (error) {
                throw error
            }

            return
        }

        const { error } = await this.db
            .from('shared_resource_visits')
            .update({
                last_viewed_at: new Date().toISOString(),
                view_count: existingVisit.view_count + 1,
            })
            .eq('id', existingVisit.id)

        if (error) {
            throw error
        }
    }

    async listSharedResourceVisitsForUser(
        userId: string,
    ): Promise<SharedResourceVisitRow[]> {
        const { data, error } = await this.db
            .from('shared_resource_visits')
            .select('*')
            .eq('user_id', userId)
            .order('last_viewed_at', { ascending: false })

        if (error) {
            throw error
        }

        return data
    }

    async deleteSharedResourceVisit(params: {
        userId: string
        sharedResourceId: string
    }): Promise<boolean> {
        const { data, error } = await this.db
            .from('shared_resource_visits')
            .delete()
            .eq('user_id', params.userId)
            .eq('shared_resource_id', params.sharedResourceId)
            .select('id')

        if (error) {
            throw error
        }

        return (data?.length ?? 0) > 0
    }

    async updateSharedResourceVisitAlias(params: {
        userId: string
        sharedResourceId: string
        alias?: string
    }): Promise<boolean> {
        const normalizedAlias = params.alias?.trim() || null
        const { data, error } = await this.db
            .from('shared_resource_visits')
            .update({
                alias: normalizedAlias,
            })
            .eq('user_id', params.userId)
            .eq('shared_resource_id', params.sharedResourceId)
            .select('id')

        if (error) {
            throw error
        }

        return (data?.length ?? 0) > 0
    }

    async updateSharedResource(
        id: string,
        updates: TablesUpdate<'shared_resources'>,
    ): Promise<void> {
        const { error } = await this.db
            .from('shared_resources')
            .update(updates)
            .eq('id', id)

        if (error) {
            throw error
        }
    }

    async updateOwnedPublicSharedResourceMetadata(params: {
        sharedResourceId: string
        ownerUserId: string
        resourceType?: SharedResourceType
        title?: string
        description?: string
    }): Promise<boolean> {
        const allowedAccessModes =
            params.resourceType === 'library_entry'
                ? ([
                      'granted',
                      'public_link',
                      'public_link_contribute',
                  ] as const)
                : (['public_link', 'public_link_contribute'] as const)
        let query = this.db
            .from('shared_resources')
            .update({
                title: params.title?.trim() || null,
                description: params.description?.trim() || null,
            })
            .eq('id', params.sharedResourceId)
            .eq('owner_user_id', params.ownerUserId)
            .in('access_mode', allowedAccessModes)
            .select('id')

        if (params.resourceType != null) {
            query = query.eq('resource_type', params.resourceType)
        }

        const { data, error } = await query

        if (error) {
            throw error
        }

        return (data?.length ?? 0) > 0
    }

    async deleteOwnedPublicSharedResource(params: {
        sharedResourceId: string
        ownerUserId: string
        resourceType?: SharedResourceType
    }): Promise<boolean> {
        const allowedAccessModes =
            params.resourceType === 'library_entry'
                ? ([
                      'granted',
                      'public_link',
                      'public_link_contribute',
                  ] as const)
                : (['public_link', 'public_link_contribute'] as const)
        let query = this.db
            .from('shared_resources')
            .delete()
            .eq('id', params.sharedResourceId)
            .eq('owner_user_id', params.ownerUserId)
            .in('access_mode', allowedAccessModes)
            .select('id')

        if (params.resourceType != null) {
            query = query.eq('resource_type', params.resourceType)
        }

        const { data, error } = await query

        if (error) {
            throw error
        }

        return (data?.length ?? 0) > 0
    }

    async getOwnerTagEntitiesByIds(params: {
        ownerUserId: string
        tagIds: string[]
    }): Promise<TagEntity[]> {
        if (params.tagIds.length === 0) {
            return []
        }

        const { data, error } = await this.db
            .from('user_tags')
            .select('*')
            .eq('user_id', params.ownerUserId)
            .in('id', params.tagIds)

        if (error) {
            throw error
        }

        return data.map((row) => {
            const specialType = getSpecialTagTypeFromTag({
                id: row.id,
                name: row.name,
                special_type: row.special_type,
            })

            return {
                id: row.id,
                name: row.name,
                created_at: new Date(row.created_at).getTime(),
                updated_at: new Date(row.updated_at).getTime(),
                special_type: specialType,
                hidden: row.hidden,
            }
        })
    }
}
