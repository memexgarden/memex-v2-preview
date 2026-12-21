import type { SpecialTagType } from '@app/common/features/page-interactions/constants'
import type { TaskState } from '@app/common/features/core/logic/logic'
import type {
    FilterSidebarGroupKey,
    FilterSectionKey,
} from '../search-container/filter-sidebar-model'

/** A click or key event. Other events have no modifier keys. */
export type SidebarModifierKeyEvent =
    | Event
    | { metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean }

export type SidebarKeyboardEvent = {
    key: string
    preventDefault: () => void
    stopPropagation: () => void
}

export type SidebarScrollEvent = {
    target: EventTarget | null
}

export type SidebarPointerEvent = {
    stopPropagation: () => void
    currentTarget: HTMLElement
}

export function getDomainRowId(domain: string): string {
    return `domain:${domain}`
}

export function getNamedEntityRowId(namedEntityId: string): string {
    return `named-entity:${namedEntityId}`
}

export type ViewListScope = 'mine' | 'shared'

/** My Library and Views count as loading until their first load ends: `pristine` (the load has not started yet) shows the same spinner as `running`. */
export function isLibraryResourceLoading(loadState?: TaskState): boolean {
    return loadState === 'pristine' || loadState === 'running'
}

export const FILTER_SIDEBAR_GROUP_SECTION_KEYS: Record<
    FilterSidebarGroupKey,
    readonly FilterSectionKey[]
> = {
    library: ['favorites', 'views'],
    filters: [
        'relevance',
        'viewMode',
        'searchTerms',
        'timeRange',
        'contentTypes',
        'domains',
        'namedEntities',
        'tags',
    ],
}

export function isBulkCollapseClick(event: SidebarModifierKeyEvent): boolean {
    return (
        ('metaKey' in event && event.metaKey === true) ||
        ('ctrlKey' in event && event.ctrlKey === true) ||
        ('shiftKey' in event && event.shiftKey === true)
    )
}

/** The X interactions that the X post pill offers as filters, each backed by its special tag. */
export const X_POST_SAVE_TYPE_FILTERS: ReadonlyArray<{
    type: SpecialTagType
    label: string
}> = [
    { type: 'bookmark', label: 'Bookmarks' },
    { type: 'like', label: 'Likes' },
    { type: 'retweet', label: 'Retweets' },
]
