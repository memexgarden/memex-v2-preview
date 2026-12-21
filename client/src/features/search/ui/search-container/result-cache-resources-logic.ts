import type { SearchResultScopedCache } from './index'
import { Logic } from '@app/common/features/core/logic/logic'
import type { ContentScriptGlobalUILogic } from '@/features/global-ui-state/ui/content-script-logic'
import type { ExtUIContextType } from '@/ui-scripts/types'

type GlobalState = ExtUIContextType<ContentScriptGlobalUILogic>['globalState']

/** The global content cache as the results pane reads it. */
export interface SearchResultCacheSnapshot {
    contentEntitiesById: GlobalState['contentEntities']
    referencesByContentEntityId: GlobalState['referencesByContentEntityId']
}

/**
 * What a result card shows from the cache: its hydrated entity (by identity)
 * and the signature of its scoped cache (its referenced entities and
 * reference rows).
 */
export interface SearchResultCacheRelevance {
    hydratedEntity: unknown
    signature: string
}

export interface SearchResultCacheResourcesInputs {
    /** The results of the pane; promo items carry `listItemType`. */
    allResults: ReadonlyArray<object>
    searchResultReferencesByContentEntityId: unknown
    currentContentEntityId?: string
    suppressedAnnotationReferenceEntityIds?: string[]
}

export interface SearchResultCacheResourcesDependencies {
    globalLogic: Pick<
        ExtUIContextType<ContentScriptGlobalUILogic>['globalLogic'],
        'state' | 'subscribe'
    >
    searchLogic: {
        readonly state: { readonly filteredResults: unknown }
        subscribe(listener: () => void): () => void
    }
    /** A module-level function, so the deps keep their identity. */
    getResultCacheRelevance: (
        item: object,
        snapshot: SearchResultCacheSnapshot,
        inputs: SearchResultCacheResourcesInputs,
    ) => SearchResultCacheRelevance | null
}

type RelevanceByKey = Map<string, SearchResultCacheRelevance>

/**
 * Follows the global content cache for the results pane. The pane renders from
 * `snapshot`, which changes only when a cache write changes what a shown
 * result card displays, so writes to other entities do not rerender the
 * results. It also holds the scoped caches of the result cards.
 */
export class SearchResultCacheResourcesLogic extends Logic<
    SearchResultCacheResourcesDependencies & {
        initialInputs: SearchResultCacheResourcesInputs
    },
    { snapshot: SearchResultCacheSnapshot }
> {
    private readonly scopedCacheByKey = new Map<
        string,
        { signature: string; cache: SearchResultScopedCache }
    >()
    /** The relevance of the shown results in `state.snapshot`. */
    private publishedRelevance: RelevanceByKey
    private sourceResults: unknown

    constructor(
        deps: SearchResultCacheResourcesDependencies & {
            initialInputs: SearchResultCacheResourcesInputs
        },
    ) {
        const snapshot = readSnapshot(deps.globalLogic.state)
        super({ deps, initialState: { snapshot } })
        this.publishedRelevance = this.getRelevance(
            snapshot,
            deps.initialInputs,
        )
        this.sourceResults = deps.searchLogic.state.filteredResults
    }

    protected async onInitialize(): Promise<void> {
        this.registerCleanup(
            this.deps.globalLogic.subscribe(() => this.syncSnapshot()),
        )
        this.registerCleanup(
            this.deps.searchLogic.subscribe(() => this.syncSourceResults()),
        )
        this.syncSnapshot()
    }

    /**
     * The search writes the entities of new results to the global cache
     * before it sets the results. So when the results change, the live
     * cache covers them, and publishing it then lets the render that mounts
     * their cards (also a deferred one) find their entries. The pane renders
     * for new results anyway. Waiting for the inputs, which arrive after that
     * commit, would render each new card a second time.
     */
    private syncSourceResults(): void {
        const { filteredResults } = this.deps.searchLogic.state
        if (filteredResults === this.sourceResults) {
            return
        }
        this.sourceResults = filteredResults
        const live = readSnapshot(this.deps.globalLogic.state)
        if (isSameSnapshot(live, this.state.snapshot)) {
            return
        }
        // Until the new inputs arrive, later writes are measured against the
        // results of the last commit and this snapshot.
        this.publishedRelevance = this.getRelevance(live, this.currentInputs)
        this.setState({ snapshot: live })
    }

    protected onInputsChange(previous: SearchResultCacheResourcesInputs): void {
        const inputs = this.currentInputs
        const haveResultsChanged = !areSameItems(
            previous.allResults,
            inputs.allResults,
        )
        if (
            !haveResultsChanged &&
            previous.searchResultReferencesByContentEntityId ===
                inputs.searchResultReferencesByContentEntityId &&
            previous.currentContentEntityId === inputs.currentContentEntityId &&
            (previous.suppressedAnnotationReferenceEntityIds ?? []).join(
                '\0',
            ) ===
                (inputs.suppressedAnnotationReferenceEntityIds ?? []).join('\0')
        ) {
            return
        }
        if (haveResultsChanged) {
            this.pruneScopedCaches()
        }
        // The published snapshot may lack writes that did not concern the
        // previous results; measure the new results against it again.
        this.publishedRelevance = this.getRelevance(
            this.state.snapshot,
            this.currentInputs,
        )
        this.syncSnapshot()
    }

    /**
     * Returns the cached scoped cache of a result card while its signature
     * stays the same, so the card keeps receiving the same object.
     */
    resolveStableScopedCache = (
        cacheKey: string,
        snapshot: { signature: string; cache: SearchResultScopedCache },
    ): SearchResultScopedCache => {
        const cached = this.scopedCacheByKey.get(cacheKey)
        if (cached != null && cached.signature === snapshot.signature) {
            return cached.cache
        }
        this.scopedCacheByKey.set(cacheKey, {
            signature: snapshot.signature,
            cache: snapshot.cache,
        })
        return snapshot.cache
    }

    private syncSnapshot(): void {
        const live = readSnapshot(this.deps.globalLogic.state)
        if (isSameSnapshot(live, this.state.snapshot)) {
            return
        }
        const liveRelevance = this.getRelevance(live, this.currentInputs)
        if (isSameRelevance(this.publishedRelevance, liveRelevance)) {
            return
        }
        this.publishedRelevance = liveRelevance
        this.setState({ snapshot: live })
    }

    private getRelevance(
        snapshot: SearchResultCacheSnapshot,
        inputs: SearchResultCacheResourcesInputs,
    ): RelevanceByKey {
        const relevanceByKey: RelevanceByKey = new Map()
        for (const item of inputs.allResults) {
            const key = getResultKey(item)
            if (key == null) {
                continue
            }
            const relevance = this.deps.getResultCacheRelevance(
                item,
                snapshot,
                inputs,
            )
            if (relevance != null) {
                relevanceByKey.set(key, relevance)
            }
        }
        return relevanceByKey
    }

    private pruneScopedCaches(): void {
        const visibleResultCacheKeys = new Set<string>()
        for (const item of this.currentInputs.allResults) {
            const key = getResultKey(item)
            if (key != null) {
                visibleResultCacheKeys.add(key)
            }
        }
        for (const cachedId of this.scopedCacheByKey.keys()) {
            if (!visibleResultCacheKeys.has(cachedId)) {
                this.scopedCacheByKey.delete(cachedId)
            }
        }
    }
}

function readSnapshot(state: GlobalState): SearchResultCacheSnapshot {
    return {
        contentEntitiesById: state.contentEntities,
        referencesByContentEntityId: state.referencesByContentEntityId,
    }
}

function isSameSnapshot(
    left: SearchResultCacheSnapshot,
    right: SearchResultCacheSnapshot,
): boolean {
    return (
        left.contentEntitiesById === right.contentEntitiesById &&
        left.referencesByContentEntityId === right.referencesByContentEntityId
    )
}

function areSameItems(
    left: ReadonlyArray<object>,
    right: ReadonlyArray<object>,
): boolean {
    return (
        left === right ||
        (left.length === right.length &&
            left.every((item, index) => item === right[index]))
    )
}

function getResultKey(item: object): string | undefined {
    if ('listItemType' in item) {
        return undefined
    }
    const result = item as { id?: string; renderKey?: string }
    return result.renderKey ?? result.id
}

function isSameRelevance(left: RelevanceByKey, right: RelevanceByKey): boolean {
    if (left.size !== right.size) {
        return false
    }
    for (const [key, relevance] of left) {
        const other = right.get(key)
        if (
            other == null ||
            other.hydratedEntity !== relevance.hydratedEntity ||
            other.signature !== relevance.signature
        ) {
            return false
        }
    }
    return true
}
