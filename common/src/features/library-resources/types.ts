import type { TagEntity } from '../page-interactions/types'
import type { TagFolder } from '../tag-picker/types'
import type { ViewListItem } from '../views/types'

export type LibraryResourceSnapshot = {
    views: ViewListItem[]
    tags: TagEntity[]
    tagFolders: TagFolder[]
    /**
     * False when the snapshot omitted the full tag list (e.g. startup boot
     * bundle) so callers do not treat `tags` as a complete cache.
     * Defaults to true when omitted.
     */
    tagsIncluded?: boolean
}

export type LibraryResourcesScopeInput =
    | { type: 'currentUser' }
    | { type: 'user'; userId: string }

export type ListLibraryResourcesInput = {
    scope?: LibraryResourcesScopeInput
}

export type SetViewPublicInput = {
    viewId: string
    isPublic: boolean
}

export type SetViewPublicOutput = SetViewPublicInput
