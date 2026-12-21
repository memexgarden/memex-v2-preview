import { useDeferredValue, type ComponentType } from 'react'
import type { SearchResultsPaneProps } from './index'

type DeferredSearchResultsPaneProps = SearchResultsPaneProps & {
    Pane: ComponentType<SearchResultsPaneProps>
}

/**
 * Renders a new result set of the results pane in a deferred render.
 *
 * Logic state reaches React through `useSyncExternalStore`, whose updates
 * React renders synchronously. Mounting the cards of new results in that
 * render would block the main thread, and with it CSS transitions such as an
 * opening filter section, for the whole render. So the props that describe
 * the result set go through `useDeferredValue`. The urgent render keeps the
 * set of the last commit (the skeleton or the old results). React then
 * renders the new set in a transition lane, which it time-slices, and starts
 * that render again when newer props arrive.
 *
 * In each render these props belong to one set: an urgent render gets the
 * values of the last commit for each of them, a deferred render the latest
 * values for each of them. Layout, selection and the other props stay urgent.
 */
export const DeferredSearchResultsPane = ({
    Pane,
    ...props
}: DeferredSearchResultsPaneProps) => {
    const allResults = useDeferredValue(props.allResults)
    const loadState = useDeferredValue(props.loadState)
    const loadMoreState = useDeferredValue(props.loadMoreState)
    const canLoadMore = useDeferredValue(props.canLoadMore)
    const filteredResultsCount = useDeferredValue(props.filteredResultsCount)
    const errorMessage = useDeferredValue(props.errorMessage)
    const searchQualityWarning = useDeferredValue(props.searchQualityWarning)
    const searchPaginationWarning = useDeferredValue(
        props.searchPaginationWarning,
    )
    const query = useDeferredValue(props.query)
    const snippets = useDeferredValue(props.snippets)
    const references = useDeferredValue(
        props.searchResultReferencesByContentEntityId,
    )
    const contentEntitySetUpdateMode = useDeferredValue(
        props.contentEntitySetUpdateMode,
    )
    return (
        <Pane
            {...props}
            allResults={allResults}
            loadState={loadState}
            loadMoreState={loadMoreState}
            canLoadMore={canLoadMore}
            filteredResultsCount={filteredResultsCount}
            errorMessage={errorMessage}
            searchQualityWarning={searchQualityWarning}
            searchPaginationWarning={searchPaginationWarning}
            query={query}
            snippets={snippets}
            searchResultReferencesByContentEntityId={references}
            contentEntitySetUpdateMode={contentEntitySetUpdateMode}
        />
    )
}
