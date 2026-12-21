import type {
    SharedNoteSourceListItem,
    SharedResourceGrantListItem,
} from '@app/common/features/sharing/types'

export function formatSharedSourceDate(value: string): string {
    const date = new Date(value)
    if (Number.isNaN(date.getTime())) {
        return ''
    }

    return date.toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
    })
}

export function formatSharedSourceCurrentUserRole(
    source: SharedNoteSourceListItem,
    currentUserId?: string,
): string {
    if (currentUserId != null && source.ownerUserId === currentUserId) {
        return 'Creator'
    }

    return source.currentUserRole === 'writer' ? 'You: Write' : 'You: Read'
}

export function getSharedSourceTitle(source: SharedNoteSourceListItem): string {
    const title = source.title?.trim()
    if (title) {
        return title
    }

    if (source.resourceType === 'view') {
        return 'Shared view'
    }

    return formatSharedSourceDate(source.currentUserGrantCreatedAt)
}

export function getSharedSourceViewFavicon(
    source: SharedNoteSourceListItem,
): string | null {
    if (
        source.resourceType !== 'view' ||
        source.metadata == null ||
        typeof source.metadata !== 'object' ||
        Array.isArray(source.metadata)
    ) {
        return null
    }

    const favicon = (source.metadata as { favicon?: unknown }).favicon
    return typeof favicon === 'string' && favicon.trim().length > 0
        ? favicon.trim()
        : null
}

export function getSharedSourceAccess(source: SharedNoteSourceListItem) {
    return source.participants.reduce(
        (access, participant) => {
            if (participant.role === 'owner' || participant.role === 'writer') {
                access.write.push(participant.userId)
            } else {
                access.read.push(participant.userId)
            }

            return access
        },
        { write: [] as string[], read: [] as string[] },
    )
}

export function formatGrantRole(
    role: SharedResourceGrantListItem['role'],
): string {
    return role === 'writer' ? 'Collaborate' : 'Read'
}
