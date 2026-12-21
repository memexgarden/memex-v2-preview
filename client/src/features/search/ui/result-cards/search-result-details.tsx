import {
    createContext,
    useContext,
    useLayoutEffect,
    useSyncExternalStore,
    type ReactNode,
} from 'react'
import type { ContentEntity } from '@app/common/features/page-interactions/types'
import type { TaskState } from '@app/common/features/core/logic/logic'
import { Alert, AlertDescription } from '@/features/core/ui/coss/alert'
import {
    useLogicState,
    type LogicStateStore,
} from '@/features/core/logic/use-logic-state'
import type { SearchLogicState } from '../search-container/logic'
import type { ExtUIContextType } from '@/ui-scripts/types'

type SearchResultDetailsState = Pick<
    SearchLogicState,
    | 'annotationHydrationState'
    | 'searchResultNotePresenceByContentEntityId'
    | 'browsePendingTagNamesByContentEntityId'
    | 'browseReferenceStateByContentEntityId'
>
type ReferenceCacheState = Pick<
    ExtUIContextType['globalState'],
    'contentEntities' | 'referencesByContentEntityId'
>

const emptyDetailsStore: LogicStateStore<SearchResultDetailsState> = {
    state: {
        annotationHydrationState: 'idle',
        searchResultNotePresenceByContentEntityId: {},
        browsePendingTagNamesByContentEntityId: {},
        browseReferenceStateByContentEntityId: {},
    },
    subscribe: () => () => {},
}
const emptyReferenceCache: LogicStateStore<ReferenceCacheState> = {
    state: { contentEntities: {}, referencesByContentEntityId: {} },
    subscribe: () => () => {},
}

const SearchResultDetailsContext = createContext<{
    store: LogicStateStore<SearchResultDetailsState>
    contentId: string
    referenceCache?: LogicStateStore<ReferenceCacheState>
    onReferenceLayoutChange?: () => void
} | null>(null)

export function SearchResultDetailsProvider({
    store,
    contentId,
    referenceCache,
    onReferenceLayoutChange,
    children,
}: {
    store: LogicStateStore<SearchResultDetailsState>
    contentId: string
    referenceCache?: LogicStateStore<ReferenceCacheState>
    onReferenceLayoutChange?: () => void
    children: ReactNode
}) {
    return (
        <SearchResultDetailsContext.Provider
            value={{
                store,
                contentId,
                referenceCache,
                onReferenceLayoutChange,
            }}
        >
            {children}
        </SearchResultDetailsContext.Provider>
    )
}

export function useBrowseResultReferenceCache() {
    const source = useContext(SearchResultDetailsContext)
    return {
        cache: useLogicState(source?.referenceCache ?? emptyReferenceCache),
        onLayoutChange: source?.onReferenceLayoutChange,
        isBrowseResult: source?.referenceCache != null,
    }
}

export function useSearchResultDetails() {
    const source = useContext(SearchResultDetailsContext)
    const state = useLogicState(source?.store ?? emptyDetailsStore)
    return { contentId: source?.contentId, state }
}

export function useSearchResultHasNotes(isAnnotation: boolean): boolean {
    const source = useContext(SearchResultDetailsContext)
    const store = source?.store ?? emptyDetailsStore
    const getSnapshot = () => {
        const presence =
            source == null
                ? undefined
                : store.state.searchResultNotePresenceByContentEntityId[
                      source.contentId
                  ]
        return isAnnotation
            ? presence?.ownHasReplies === true ||
                  presence?.othersHaveReplies === true
            : presence?.ownHasAnnotations === true ||
                  presence?.othersHaveAnnotations === true
    }
    return useSyncExternalStore(
        (listener) => store.subscribe(listener),
        getSnapshot,
        getSnapshot,
    )
}

export function ResultCardReferenceContent({
    referenceId,
    entity,
    expectedType,
    quotedContentLoad,
    children,
}: {
    referenceId: string
    entity?: ContentEntity | null
    expectedType: 'linkedin' | 'twitter'
    quotedContentLoad?: { referenceId: string | null; state: TaskState }
    children: (entity: ContentEntity | undefined | null) => ReactNode
}) {
    const { cache, onLayoutChange, isBrowseResult } =
        useBrowseResultReferenceCache()
    const resolved = isBrowseResult
        ? (cache.contentEntities[referenceId] ?? entity)
        : entity
    const loadState =
        quotedContentLoad?.referenceId === referenceId
            ? quotedContentLoad.state
            : 'pristine'
    // Effect: updates this card's virtual height after its reference content changes.
    useLayoutEffect(() => {
        if (resolved || loadState !== 'pristine') onLayoutChange?.()
    }, [onLayoutChange, resolved, loadState])

    if (resolved?.type === expectedType) return children(resolved)
    if (loadState === 'running' || loadState === 'pristine')
        return children(undefined)
    return (
        <Alert variant={loadState === 'error' ? 'error' : 'info'}>
            <AlertDescription>
                {loadState === 'error'
                    ? 'Could not load the quoted post.'
                    : 'The quoted post is unavailable.'}
            </AlertDescription>
        </Alert>
    )
}
