import type { LibraryResourceSnapshot } from '@app/common/features/library-resources/types'
import { getSpecialTagTypeFromTag } from '@app/common/features/content-tags/types'
import type { TagEntity } from '@app/common/features/page-interactions/types'
import type { TagFolder } from '@app/common/features/tag-picker/types'
import {
    normalizeViewAiFilterDefinitions,
    type ViewAiFilterDefinition,
    type ViewEntity,
    type ViewListItem,
    type ViewScopeV1,
    type ViewSharingLinkListItem,
} from '@app/common/features/views/types'
import type { SharedResourceAccessMode } from '@app/common/features/sharing/types'

function isRecord(value: unknown): value is Record<string, unknown> {
    return value != null && typeof value === 'object' && !Array.isArray(value)
}

function readString(value: unknown, fallback = ''): string {
    return typeof value === 'string' ? value : fallback
}

function readNumber(value: unknown, fallback = 0): number {
    return typeof value === 'number' && Number.isFinite(value)
        ? value
        : fallback
}

function readViewAiFilters(value: unknown): ViewAiFilterDefinition[] {
    return Array.isArray(value)
        ? normalizeViewAiFilterDefinitions(value as ViewAiFilterDefinition[])
        : []
}

function readViewScope(value: unknown): ViewScopeV1 {
    return isRecord(value)
        ? (value as ViewScopeV1)
        : {
              version: 1,
              expression: { type: 'group', operator: 'AND', children: [] },
          }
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

function mapViewEntity(value: unknown): ViewEntity | null {
    if (!isRecord(value)) return null

    return {
        id: readString(value.id),
        userId: readString(value.userId),
        title: readString(value.title),
        description: readString(value.description),
        favicon: readString(value.favicon),
        scope: readViewScope(value.scope),
        aiFilters: readViewAiFilters(value.aiFilters),
        revision: readNumber(value.revision, 1),
        createdAt: readString(value.createdAt),
        updatedAt: readString(value.updatedAt),
    }
}

function mapViewSharingLink(value: unknown): ViewSharingLinkListItem | null {
    if (!isRecord(value)) return null
    const sharedResourceId = readString(value.sharedResourceId)
    const accessMode = readSharingAccessMode(value.accessMode)
    if (!sharedResourceId || accessMode == null) return null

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
    if (!sharedResourceId || accessMode == null) return undefined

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

function mapViewListItem(value: unknown): ViewListItem | null {
    const view = mapViewEntity(value)
    if (!view || !isRecord(value)) return null

    const accessRole = value.accessRole
    if (
        accessRole !== 'owner' &&
        accessRole !== 'writer' &&
        accessRole !== 'viewer'
    ) {
        throw new Error('Library view has an invalid access role')
    }

    return {
        ...view,
        accessRole,
        sharing: mapViewSharing(value.sharing),
    }
}

export function mapTagEntity(
    value: unknown,
    options?: { userId?: string },
): TagEntity | null {
    if (!isRecord(value)) return null
    const id = readString(value.id)
    if (!id) return null

    const tagType =
        typeof value.tag_type === 'string' && value.tag_type.length > 0
            ? (value.tag_type as TagEntity['tag_type'])
            : undefined
    const externalId =
        typeof value.external_id === 'string' && value.external_id.length > 0
            ? value.external_id
            : undefined
    const avatarPath =
        typeof value.avatar_path === 'string' && value.avatar_path.length > 0
            ? value.avatar_path
            : undefined
    const enclosingUserId = options?.userId?.trim() || undefined

    return {
        id,
        name: readString(value.name),
        user_id: readString(value.user_id) || enclosingUserId,
        created_at: readNumber(value.created_at, 0),
        updated_at: readNumber(value.updated_at, 0),
        special_type: getSpecialTagTypeFromTag({
            special_type:
                typeof value.special_type === 'string'
                    ? value.special_type
                    : null,
        }),
        ...(tagType != null ? { tag_type: tagType } : {}),
        ...(externalId != null ? { external_id: externalId } : {}),
        ...(avatarPath != null ? { avatar_path: avatarPath } : {}),
        hidden: value.hidden === true,
    }
}

function mapTagFolder(value: unknown): TagFolder | null {
    if (!isRecord(value)) return null

    return {
        id: readString(value.id),
        name: readString(value.name),
        parent_id: readString(value.parent_id),
        members: Array.isArray(value.members)
            ? (value.members as TagFolder['members'])
            : [],
        created_at: readNumber(value.created_at, 0),
        updated_at: readNumber(value.updated_at, 0),
    }
}

export function mapLibraryResourceSnapshot(
    value: unknown,
    options?: { userId?: string },
): LibraryResourceSnapshot {
    const payload = isRecord(value) ? value : {}
    const views = Array.isArray(payload.views) ? payload.views : []
    const hasTagsArray = Array.isArray(payload.tags)
    const tagsIncluded = payload.tagsIncluded === false ? false : hasTagsArray
    const tags: unknown[] = Array.isArray(payload.tags) ? payload.tags : []
    const tagFolders = Array.isArray(payload.tagFolders)
        ? payload.tagFolders
        : []
    const userId =
        options?.userId?.trim() ||
        (typeof payload.userId === 'string' ? payload.userId.trim() : '') ||
        undefined

    return {
        views: views
            .map(mapViewListItem)
            .filter((view): view is ViewListItem => view != null),
        tags: tags
            .map((tag) => mapTagEntity(tag, { userId }))
            .filter((tag): tag is TagEntity => tag != null),
        tagFolders: tagFolders
            .map(mapTagFolder)
            .filter((folder): folder is TagFolder => folder != null),
        tagsIncluded,
    }
}
