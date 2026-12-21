export const PAGE_SCOPE_WAIT_MS = 15_000
/** A page UI event and the sidebar command the app sends for it. */
export const PAGE_INTENT_COMMAND_WINDOW_MS = 3_000
/** A command whose surface did not show by then closes the panel again. */
export const COMMAND_SURFACE_TIMEOUT_MS = 2_000
/** The same while the sidebar's code still loads. */
export const COMMAND_SURFACE_LOADING_TIMEOUT_MS = 10_000

export const PAGE_SAVE_FORBIDDEN_FIELDS = [
    'id',
    'type',
    'user_id',
    'tag_ids',
    'unsaved',
    'url',
    'normalized_url',
    'external_id',
    'html',
    'entities',
    'content_id',
    'userLibraryId',
] as const

/** X pages that are not a post or a profile, where nothing is saved. */
export const X_NON_CONTENT_HANDLES = new Set([
    'home',
    'notifications',
    'messages',
    'search',
    'settings',
    'explore',
])
