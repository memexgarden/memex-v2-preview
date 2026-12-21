import { useLogic } from '@/features/core/logic/use-logic'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { TagPicker } from '@/features/tag-picker/ui'
import type { SearchFilterSidebarContentProps } from './index'
import { TagsFilterSectionLogic } from './tags-filter-section-logic'

/**
 * The picker inside the Tags section's collapsible panel. The panel
 * unmounts the picker after the section closes.
 */
export const TagsFilterSectionPicker = (props: {
    filterFolding: SearchFilterSidebarContentProps['filterFolding']
    isOpen: boolean
    touchMode: SearchFilterSidebarContentProps['touchMode']
    surface: NonNullable<SearchFilterSidebarContentProps['surface']>
    isSharedTagsLocked: boolean
    readOnly: boolean
    libraryResources: SearchFilterSidebarContentProps['values']['libraryResources']
    tagEntities: SearchFilterSidebarContentProps['values']['tagEntitiesById']
    selectedTagIds: string[]
    addTagToSearchResult: SearchFilterSidebarContentProps['actions']['addTagToSearchResult']
    onSelectTag: (tagId: string) => void
}) => {
    const { logic, state } = useLogic({
        LogicClass: TagsFilterSectionLogic,
        deps: {
            storage: {},
            services: {},
            api: {},
            filterFolding: props.filterFolding,
        },
        inputs: {
            isSidebarOpen: props.isOpen,
            focusSearchOnReopen: !props.touchMode,
            onSelectTag: props.onSelectTag,
            addTagToSearchResult: props.addTagToSearchResult,
        },
    })
    // Destructured so the compiler does not type `logic` as a ref.
    const { setContentElement, selectTag, dropSearchResultOnTag } = logic
    return (
        <div
            ref={setContentElement}
            className={cn(
                props.isSharedTagsLocked && 'pointer-events-none select-none',
                undefined,
            )}
        >
            {state.hasOpened ? (
                <TagPicker
                    displayContext="searchFilters"
                    noPopout
                    // The rows span the width of the search field above them.
                    edgeToEdgeList
                    scrollsWithContainer
                    stickySearchSurface={props.surface}
                    autoFocusSearch={!props.touchMode && props.isOpen}
                    readOnly={props.readOnly}
                    hideFolders
                    libraryResources={props.libraryResources}
                    tagEntities={props.tagEntities}
                    selectedTagIds={props.selectedTagIds}
                    selectCreatedTags={false}
                    onSelect={selectTag}
                    onDropSearchResultOnTag={dropSearchResultOnTag}
                />
            ) : null}
        </div>
    )
}
