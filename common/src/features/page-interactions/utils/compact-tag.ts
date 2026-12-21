import {
    getSpecialTagTypeFromTag,
    getTagTypeFromTag,
    type SpecialTagType,
    type TagType,
} from '../constants'
import type { TagEntity } from '../types'

export type CompactTagEntity = {
    id: string
    name: string
    user_id?: string
    special_type?: SpecialTagType
    tag_type?: TagType
    hidden?: true
    external_id?: string
    avatar_path?: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value != null && typeof value === 'object' && !Array.isArray(value)
}

function parseOptionalTimestamp(value: unknown): number {
    if (typeof value === 'number' && Number.isFinite(value)) {
        return value
    }
    if (typeof value === 'string' && value.length > 0) {
        const parsed = Date.parse(value)
        if (Number.isFinite(parsed)) {
            return parsed
        }
    }
    return 0
}

export function serializeCompactTagEntity(
    tag: TagEntity,
    ownerUserId?: string,
): CompactTagEntity {
    const compact: CompactTagEntity = {
        id: tag.id,
        name: tag.name,
    }

    if (
        typeof tag.user_id === 'string' &&
        tag.user_id.length > 0 &&
        tag.user_id !== ownerUserId
    ) {
        compact.user_id = tag.user_id
    }

    if (tag.special_type != null) {
        compact.special_type = tag.special_type
    }

    if (tag.tag_type != null && (tag.tag_type as string) !== 'user') {
        compact.tag_type = tag.tag_type
    }

    if (tag.hidden === true) {
        compact.hidden = true
    }

    if (typeof tag.external_id === 'string' && tag.external_id.length > 0) {
        compact.external_id = tag.external_id
    }

    if (typeof tag.avatar_path === 'string' && tag.avatar_path.length > 0) {
        compact.avatar_path = tag.avatar_path
    }

    return compact
}

export function hydrateCompactTagEntity(
    raw: unknown,
    defaultUserId?: string,
): TagEntity | null {
    if (!isRecord(raw)) {
        return null
    }

    const id = typeof raw.id === 'string' ? raw.id : ''
    const name = typeof raw.name === 'string' ? raw.name : ''
    if (!id || !name) {
        return null
    }

    const rawUserId =
        typeof raw.user_id === 'string' && raw.user_id.length > 0
            ? raw.user_id
            : undefined
    const resolvedUserId =
        rawUserId ??
        (typeof defaultUserId === 'string' && defaultUserId.length > 0
            ? defaultUserId
            : undefined)

    return {
        id,
        name,
        user_id: resolvedUserId,
        created_at: parseOptionalTimestamp(raw.created_at),
        updated_at: parseOptionalTimestamp(raw.updated_at),
        special_type: getSpecialTagTypeFromTag({
            id,
            name,
            special_type:
                typeof raw.special_type === 'string' ? raw.special_type : null,
        }),
        tag_type: getTagTypeFromTag({
            tag_type: typeof raw.tag_type === 'string' ? raw.tag_type : null,
        }),
        hidden: raw.hidden === true,
        external_id:
            typeof raw.external_id === 'string' && raw.external_id.length > 0
                ? raw.external_id
                : undefined,
        avatar_path:
            typeof raw.avatar_path === 'string' && raw.avatar_path.length > 0
                ? raw.avatar_path
                : undefined,
    }
}

export function hydrateCompactTagEntities(
    rawTags: unknown,
    defaultUserId?: string,
): TagEntity[] {
    if (!Array.isArray(rawTags) || rawTags.length === 0) {
        return []
    }

    const hydrated: TagEntity[] = []
    for (const raw of rawTags) {
        const tag = hydrateCompactTagEntity(raw, defaultUserId)
        if (tag) {
            hydrated.push(tag)
        }
    }
    return hydrated
}
