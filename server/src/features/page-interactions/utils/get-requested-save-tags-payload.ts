import {
    type SaveContentInputInternal,
    type SaveContentUrlInput,
} from './save-content-entity-shared'

export function getRequestedSaveTagsPayload(
    payload: SaveContentUrlInput,
): Pick<SaveContentInputInternal, 'tags' | 'tag_ids'> {
    return {
        ...(payload.tags?.length ? { tags: payload.tags } : {}),
        ...(payload.tag_ids?.length ? { tag_ids: payload.tag_ids } : {}),
    }
}
