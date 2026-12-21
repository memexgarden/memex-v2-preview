import type { TagEntity } from '@app/common/features/page-interactions/types'
import {
    getSpecialTagTypeFromTag,
    isTagType,
} from '@app/common/features/content-tags/types'
import type {
    CreateViewInput,
    CreateViewOutput,
    DeleteViewInput,
    DeleteViewOutput,
    ListViewsOutput,
    UpdateViewInput,
    UpdateViewOutput,
    ViewAiFilterDefinition,
    ViewEntity,
    ViewListItem,
    ViewScopeV1,
    ViewSharingLinkListItem,
} from '@app/common/features/views/types'
import type { PublicUserProfile } from '@app/common/features/users/cloud-functions/types'
import type { SharedResourceAccessMode } from '@app/common/features/sharing/types'
import {
    normalizeViewAiFilterDefinitions,
    normalizeViewConfiguration,
} from '@app/common/features/views/normalize'
import type { CommonStorageModuleDeps } from '@app/common/storage/types'
import { assertAuthenticatedUserId } from '@app/common/storage/auth-assertion'
import type {
    CommonJson,
    CommonDataClient,
} from '@app/common/storage/database-client-types'

type ViewRow =
    import('@app/common/storage/database.types').Database['public']['Tables']['views']['Row']
type Json =
    import('@app/common/storage/database.types').Database['public']['Functions']['list_library_resources']['Returns']

type ViewsStorageDeps = CommonStorageModuleDeps

export function viewRowToEntity(row: ViewRow): ViewEntity {
    const expandedRow = row as ViewRow & Record<string, unknown>

    return {
        id: row.id,
        userId: row.user_id,
        title: row.title,
        description: row.description,
        favicon: row.favicon,
        scope: (expandedRow.editor_scope ?? row.scope) as ViewScopeV1,
        aiFilters: mapViewAiFilters(expandedRow.ai_filters),
        revision: readInteger(expandedRow.revision, 1),
        createdAt: row.created_at,
        updatedAt: row.updated_at,
    }
}

export function viewScopeToJson(scope: ViewScopeV1): CommonJson {
    return JSON.parse(JSON.stringify(scope)) as CommonJson
}

function normalizeFavicon(favicon?: string): string {
    return favicon?.trim().slice(0, 64) ?? ''
}

function viewAiFiltersToJson(
    aiFilters: readonly ViewAiFilterDefinition[],
): CommonJson {
    return JSON.parse(JSON.stringify(aiFilters)) as CommonJson
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value != null && typeof value === 'object' && !Array.isArray(value)
}

function readString(value: unknown, fallback = ''): string {
    return typeof value === 'string' ? value : fallback
}

function readStringArray(value: unknown): string[] {
    if (!Array.isArray(value)) return []
    return value.filter((item): item is string => typeof item === 'string')
}

function readInteger(value: unknown, fallback: number): number {
    return Number.isSafeInteger(value) ? (value as number) : fallback
}

function readNullableString(value: unknown): string | null {
    return typeof value === 'string' ? value : null
}

function mapViewAiFilters(value: unknown): ViewAiFilterDefinition[] {
    if (!Array.isArray(value)) return []
    return normalizeViewAiFilterDefinitions(value as ViewAiFilterDefinition[])
}

function readSharingAccessMode(
    value: unknown,
): SharedResourceAccessMode | undefined {
    return value === 'granted' ||
        value === 'public' ||
        value === 'public_link' ||
        value === 'public_link_contribute'
        ? value
        : undefined
}

function mapPublicUserProfile(value: unknown): PublicUserProfile | null {
    if (!isRecord(value) || !isRecord(value.socials)) return null

    return {
        userId: readString(value.userId),
        name: readNullableString(value.name),
        bio: readNullableString(value.bio),
        socials: {
            memex: readNullableString(value.socials.memex),
            x_com: readNullableString(value.socials.x_com),
            website: readNullableString(value.socials.website),
            facebook: readNullableString(value.socials.facebook),
            reddit: readNullableString(value.socials.reddit),
            tiktok: readNullableString(value.socials.tiktok),
            instagram: readNullableString(value.socials.instagram),
            substack: readNullableString(value.socials.substack),
            youtube: readNullableString(value.socials.youtube),
            other: readStringArray(value.socials.other),
        },
    }
}

function mapTagEntity(value: unknown): TagEntity | null {
    if (!isRecord(value)) return null

    return {
        id: readString(value.id),
        name: readString(value.name),
        user_id: readString(value.user_id) || undefined,
        created_at:
            typeof value.created_at === 'number'
                ? value.created_at
                : Date.now(),
        updated_at:
            typeof value.updated_at === 'number'
                ? value.updated_at
                : Date.now(),
        special_type: getSpecialTagTypeFromTag({
            special_type:
                typeof value.special_type === 'string'
                    ? value.special_type
                    : null,
        }),
        ...(isTagType(value.tag_type) ? { tag_type: value.tag_type } : {}),
        hidden: value.hidden === true,
    }
}

function mapViewSharingLink(value: unknown): ViewSharingLinkListItem | null {
    if (!isRecord(value)) return null

    const sharedResourceId = readString(value.sharedResourceId)
    const accessMode = readSharingAccessMode(value.accessMode)
    if (!sharedResourceId || accessMode == null) {
        return null
    }

    return {
        sharedResourceId,
        accessMode,
        publicToken: readString(value.publicToken) || undefined,
        createdAt: readString(value.createdAt),
        grants: [],
    }
}

function mapViewSharing(value: unknown): ViewListItem['sharing'] | undefined {
    if (!isRecord(value)) return undefined

    const sharedResourceId = readString(value.sharedResourceId)
    const accessMode = readSharingAccessMode(value.accessMode)
    if (!sharedResourceId || accessMode == null) {
        return undefined
    }

    const links = Array.isArray(value.links)
        ? value.links
              .map(mapViewSharingLink)
              .filter((link): link is ViewSharingLinkListItem => link != null)
        : []

    return {
        sharedResourceId,
        accessMode,
        publicToken: readString(value.publicToken) || undefined,
        grants: [],
        links,
    }
}

function mapViewListItem(
    value: unknown,
    currentUserId: string,
): ViewListItem | null {
    if (!isRecord(value) || !isRecord(value.access)) return null

    const access = {
        ownerUserId: readString(value.access.ownerUserId),
        writeUserIds: readStringArray(value.access.writeUserIds),
        readUserIds: readStringArray(value.access.readUserIds),
    }
    const scope: ViewScopeV1 = isRecord(value.scope)
        ? (value.scope as ViewScopeV1)
        : {
              version: 1,
              expression: { type: 'group', operator: 'AND', children: [] },
          }
    const accessRole =
        access.ownerUserId === currentUserId
            ? 'owner'
            : access.writeUserIds.includes(currentUserId)
              ? 'writer'
              : 'viewer'

    const view: ViewListItem = {
        id: readString(value.id),
        userId: readString(value.userId),
        title: readString(value.title),
        description: readString(value.description),
        favicon: readString(value.favicon),
        scope,
        aiFilters: mapViewAiFilters(value.aiFilters),
        revision: readInteger(value.revision, 1),
        accessRole,
        access,
        ownerProfile: mapPublicUserProfile(value.ownerProfile),
        sharing: mapViewSharing(value.sharing),
        createdAt: readString(value.createdAt),
        updatedAt: readString(value.updatedAt),
    }

    return view
}

function mapListViewsOutput(
    value: Json,
    currentUserId: string,
): ListViewsOutput {
    const payload = isRecord(value) ? value : {}
    const views = Array.isArray(payload.views) ? payload.views : []
    const tagEntities = Array.isArray(payload.tagEntities)
        ? payload.tagEntities
        : Array.isArray(payload.tags)
          ? payload.tags
          : []

    return {
        views: views
            .map((view) => mapViewListItem(view, currentUserId))
            .filter((view): view is ViewListItem => view != null),
        tagEntities: tagEntities
            .map(mapTagEntity)
            .filter((tag): tag is TagEntity => tag != null),
    }
}

export class ViewsStorage {
    constructor(private readonly deps: ViewsStorageDeps) {}

    private getStorage(): CommonDataClient {
        return this.deps.storage
    }

    async createView(
        userId: string,
        input: CreateViewInput,
    ): Promise<CreateViewOutput> {
        assertAuthenticatedUserId(userId)
        const title = input.title.trim()
        if (!title) {
            throw new Error('View title is required')
        }
        const configuration = normalizeViewConfiguration({
            scope: input.scope,
            aiFilters: input.aiFilters,
        })
        const { data: viewId, error } = await this.getStorage().rpc(
            'create_view_with_ai',
            {
                p_user_id: userId,
                p_title: title,
                p_description: input.description?.trim() ?? '',
                p_favicon: normalizeFavicon(input.favicon),
                p_editor_scope: viewScopeToJson(configuration.scope),
                p_ai_filters: viewAiFiltersToJson(configuration.aiFilters),
            },
        )

        if (error) throw error
        const { data, error: readError } = await this.getStorage()
            .from('views')
            .select('*')
            .eq('id', viewId)
            .eq('user_id', userId)
            .single()
        if (readError) throw readError
        return { view: viewRowToEntity(data) }
    }

    async updateView(
        userId: string,
        input: UpdateViewInput,
    ): Promise<UpdateViewOutput> {
        assertAuthenticatedUserId(userId)
        let title: string | undefined
        if (input.title != null) {
            title = input.title.trim()
            if (!title) {
                throw new Error('View title is required')
            }
        }

        const { data: current, error: currentError } = await this.getStorage()
            .from('views')
            .select('*')
            .eq('id', input.viewId)
            .eq('user_id', userId)
            .single()
        if (currentError) throw currentError
        const currentRow = current as ViewRow & Record<string, unknown>
        const configuration = normalizeViewConfiguration({
            scope:
                input.scope ??
                ((currentRow.editor_scope ?? current.scope) as ViewScopeV1),
            aiFilters:
                input.aiFilters ?? mapViewAiFilters(currentRow.ai_filters),
        })

        const { error } = await this.getStorage().rpc('update_view_with_ai', {
            p_user_id: userId,
            p_view_id: input.viewId,
            p_expected_revision:
                input.expectedRevision ?? readInteger(currentRow.revision, 1),
            ...(title !== undefined ? { p_title: title } : {}),
            ...(input.description !== undefined
                ? { p_description: input.description.trim() }
                : {}),
            ...(input.favicon !== undefined
                ? { p_favicon: normalizeFavicon(input.favicon) }
                : {}),
            p_editor_scope: viewScopeToJson(configuration.scope),
            p_ai_filters: viewAiFiltersToJson(configuration.aiFilters),
        })
        if (error) throw error

        const { data, error: readError } = await this.getStorage()
            .from('views')
            .select('*')
            .eq('id', input.viewId)
            .eq('user_id', userId)
            .single()
        if (readError) throw readError
        return { view: viewRowToEntity(data) }
    }

    async deleteView(
        userId: string,
        input: DeleteViewInput,
    ): Promise<DeleteViewOutput> {
        assertAuthenticatedUserId(userId)
        const { error } = await this.getStorage().rpc('delete_view_with_ai', {
            p_user_id: userId,
            p_view_id: input.viewId,
            ...(input.expectedRevision !== undefined
                ? { p_expected_revision: input.expectedRevision }
                : {}),
        })

        if (error) throw error
        return { success: true }
    }

    async listViews(userId: string): Promise<ListViewsOutput> {
        assertAuthenticatedUserId(userId)

        const { data, error } = await this.deps.storage.rpc(
            'list_library_resources',
            { p_scope: { type: 'currentUser' } },
        )

        if (error) throw error
        return mapListViewsOutput(data, userId)
    }
}
