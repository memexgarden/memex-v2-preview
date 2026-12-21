import { Logic } from '@app/common/features/core/logic/logic'
import type { ContentScriptGlobalUILogic } from '@/features/global-ui-state/ui/content-script-logic'
import type { CachedContentEntity } from '@/ui-scripts/content-entity-cache'
import type { ExtUIContextType } from '@/ui-scripts/types'
import type { SearchLogic } from './logic'
import type { SearchSelectionController } from './selection-controller'

type SearchContentEntitiesGlobalLogic = Pick<
    ExtUIContextType<ContentScriptGlobalUILogic>['globalLogic'],
    'state' | 'subscribe'
>

export interface SearchContentEntitiesDependencies {
    globalLogic: SearchContentEntitiesGlobalLogic
    selectionController: Pick<
        SearchSelectionController,
        'getStateSnapshot' | 'subscribe'
    >
    searchLogic: Pick<SearchLogic, 'state' | 'subscribe'>
}

export interface SearchContentEntitiesState {
    /**
     * The cached entities the search component reads itself: the selected
     * results while the selection view is shown, the pending search entries,
     * the current page and the inline notes view's entity.
     */
    contentEntitiesById: Readonly<Record<string, CachedContentEntity>>
}

const EMPTY_CONTENT_ENTITIES: Readonly<Record<string, CachedContentEntity>> = {}

/**
 * Follows the global content cache for the few entities the search component
 * shows outside the result cards, so the component does not subscribe to the
 * whole cache. The subset keeps its identity until one of its entries changes.
 */
export class SearchContentEntitiesLogic extends Logic<
    SearchContentEntitiesDependencies,
    SearchContentEntitiesState
> {
    private lastContentEntities: Record<string, CachedContentEntity>
    private lastIdsKey: string

    constructor(deps: SearchContentEntitiesDependencies) {
        const ids = getSearchContentEntityIds(deps)
        const contentEntities = deps.globalLogic.state.contentEntities
        super({
            deps,
            initialState: {
                contentEntitiesById: pickContentEntities(
                    contentEntities,
                    ids,
                    EMPTY_CONTENT_ENTITIES,
                ),
            },
        })
        this.lastContentEntities = contentEntities
        this.lastIdsKey = ids.join('\0')
    }

    protected async onInitialize(): Promise<void> {
        const sync = () => this.sync()
        this.registerCleanup(this.deps.globalLogic.subscribe(sync))
        this.registerCleanup(this.deps.selectionController.subscribe(sync))
        this.registerCleanup(this.deps.searchLogic.subscribe(sync))
        this.sync()
    }

    private sync(): void {
        const contentEntities = this.deps.globalLogic.state.contentEntities
        const ids = getSearchContentEntityIds(this.deps)
        const idsKey = ids.join('\0')
        if (
            contentEntities === this.lastContentEntities &&
            idsKey === this.lastIdsKey
        ) {
            return
        }
        this.lastContentEntities = contentEntities
        this.lastIdsKey = idsKey
        const contentEntitiesById = pickContentEntities(
            contentEntities,
            ids,
            this.state.contentEntitiesById,
        )
        if (contentEntitiesById !== this.state.contentEntitiesById) {
            this.setState({ contentEntitiesById })
        }
    }
}

function getSearchContentEntityIds(
    deps: SearchContentEntitiesDependencies,
): string[] {
    const globalState = deps.globalLogic.state
    const selection = deps.selectionController.getStateSnapshot()
    const ids = new Set<string>(
        selection.isSelectionViewActive ? selection.selectedContentIds : [],
    )
    for (const id of Object.keys(globalState.pendingSearchEntries)) {
        ids.add(id)
    }
    if (globalState.currentContentEntity != null) {
        ids.add(globalState.currentContentEntity)
    }
    const notesContentViewId = deps.searchLogic.state.notesContentViewId
    if (notesContentViewId != null) {
        ids.add(notesContentViewId)
    }
    return [...ids]
}

/** The cached entries of `ids`; `previous` when no entry changed. */
function pickContentEntities(
    contentEntities: Record<string, CachedContentEntity>,
    ids: string[],
    previous: Readonly<Record<string, CachedContentEntity>>,
): Readonly<Record<string, CachedContentEntity>> {
    const next: Record<string, CachedContentEntity> = {}
    let count = 0
    let changed = false
    for (const id of ids) {
        const entity = contentEntities[id]
        if (entity == null) {
            continue
        }
        next[id] = entity
        count += 1
        if (previous[id] !== entity) {
            changed = true
        }
    }
    if (!changed && count === Object.keys(previous).length) {
        return previous
    }
    return count === 0 ? EMPTY_CONTENT_ENTITIES : next
}
