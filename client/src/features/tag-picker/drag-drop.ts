export const FOLDER_MEMBER_DRAG_MIME_TYPE = 'application/x-memex-folder-member'
export const SEARCH_RESULT_DRAG_MIME_TYPE = 'application/x-memex-search-result'

export type FolderMemberDragPayload = {
    type: 'view'
    viewId: string
}

export function serializeFolderMemberDragPayload(
    payload: FolderMemberDragPayload,
): string {
    return JSON.stringify(payload)
}

export function parseFolderMemberDragPayload(
    value: string | undefined,
): FolderMemberDragPayload | undefined {
    if (!value) {
        return undefined
    }

    try {
        const parsed = JSON.parse(value) as Partial<FolderMemberDragPayload>
        if (parsed.type === 'view' && isValidPayloadId(parsed.viewId)) {
            return {
                type: parsed.type,
                viewId: parsed.viewId,
            }
        }
    } catch {
        return undefined
    }

    return undefined
}

export type SearchResultDragPayload = {
    type: 'search-result'
    contentId: string
}

export function serializeSearchResultDragPayload(
    payload: SearchResultDragPayload,
): string {
    return JSON.stringify(payload)
}

export function parseSearchResultDragPayload(
    value: string | undefined,
): SearchResultDragPayload | undefined {
    if (!value) {
        return undefined
    }

    try {
        const parsed = JSON.parse(value) as Partial<SearchResultDragPayload>
        if (
            parsed.type === 'search-result' &&
            isValidPayloadId(parsed.contentId)
        ) {
            return {
                type: parsed.type,
                contentId: parsed.contentId,
            }
        }
    } catch {
        return undefined
    }

    return undefined
}

function isValidPayloadId(value: unknown): value is string {
    return typeof value === 'string' && value.length > 0
}
