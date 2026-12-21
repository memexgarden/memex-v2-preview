import type { SearchLogic } from './logic'
import { Logic } from '@app/common/features/core/logic/logic'
import type { ViewEntity } from '@app/common/features/views/types'
import type { DashboardLibrarySource } from './filter-sidebar-model'
import type {
    ViewsCreateDraft,
    ViewsRouteOpenRequest,
} from '@/features/views/types'

const formatViewDraftDateTime = (timestamp?: number): string => {
    if (timestamp == null || Number.isNaN(timestamp)) {
        return ''
    }
    const date = new Date(timestamp)
    const pad = (value: number) => String(value).padStart(2, '0')
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

type SearchFilterSelectionInputs = {
    externalViewFilterSeed?: {
        id: number
        view: ViewEntity
    } | null
    externalLibrarySourceSeed?: {
        id: number
    } | null
    externalSearchResetSeed?: {
        id: number
    } | null
    onOpenViewsEditor?: (request: ViewsRouteOpenRequest) => void
}

type SearchFilterSelectionLogicDependencies = {
    searchLogic: Pick<
        SearchLogic,
        | 'state'
        | 'selectDashboardContentScope'
        | 'openFilters'
        | 'selectDashboardView'
        | 'resetSearchFilters'
    >
}

/** Applies the filter seeds a parent sends and selects library sources. */
export class SearchFilterSelectionLogic extends Logic<
    SearchFilterSelectionLogicDependencies & {
        initialInputs: SearchFilterSelectionInputs
    },
    Record<never, never>
> {
    constructor(
        deps: SearchFilterSelectionLogicDependencies & {
            initialInputs: SearchFilterSelectionInputs
        },
    ) {
        super({ deps, initialState: {} })
        // A view seed present at mount is already applied through the initial
        // filter state, so only a later seed is applied here.
        this.lastAppliedViewFilterSeedId =
            deps.initialInputs.externalViewFilterSeed?.id ?? null
    }

    private lastAppliedViewFilterSeedId: number | null
    private lastAppliedLibrarySourceSeedId: number | null = null
    private lastAppliedSearchResetSeed: SearchFilterSelectionInputs['externalSearchResetSeed'] =
        null

    protected async onInitialize(): Promise<void> {
        this.applyExternalSeeds()
    }

    protected onInputsChange(): void {
        this.applyExternalSeeds()
    }

    private applyExternalSeeds(): void {
        const inputs = this.currentInputs
        const viewFilterSeed = inputs.externalViewFilterSeed
        if (
            viewFilterSeed != null &&
            this.lastAppliedViewFilterSeedId !== viewFilterSeed.id
        ) {
            this.lastAppliedViewFilterSeedId = viewFilterSeed.id
            this.deps.searchLogic.openFilters()
            void this.deps.searchLogic.selectDashboardView(
                viewFilterSeed.view.id,
                { view: viewFilterSeed.view },
            )
        }
        const librarySourceSeed = inputs.externalLibrarySourceSeed
        if (
            librarySourceSeed != null &&
            this.lastAppliedLibrarySourceSeedId !== librarySourceSeed.id
        ) {
            this.lastAppliedLibrarySourceSeedId = librarySourceSeed.id
            void this.deps.searchLogic.selectDashboardContentScope('library')
        }
        const searchResetSeed = inputs.externalSearchResetSeed
        if (
            searchResetSeed != null &&
            this.lastAppliedSearchResetSeed !== searchResetSeed
        ) {
            this.lastAppliedSearchResetSeed = searchResetSeed
            void this.deps.searchLogic.resetSearchFilters()
        }
    }

    selectLibrarySource = async (
        source: DashboardLibrarySource,
    ): Promise<void> => {
        await this.deps.searchLogic.selectDashboardContentScope(source, {
            resetTagFilters: true,
        })
    }

    /** Mounts the view dialogs host on hover or focus of the add-view button, so its click opens the editor at once. */
    preloadViewsEditor = (): void => {
        const { onOpenViewsEditor } = this.currentInputs
        onOpenViewsEditor?.({ preloadOnly: true })
    }

    /** Opens the views editor with a draft of the current query and filters. */
    saveFilterAsView = (): void => {
        const { query, selectedTagIds, contentTypes, startDate, endDate } =
            this.deps.searchLogic.state
        const createDraft: ViewsCreateDraft = {
            titleDraft: 'Filtered view',
            queryDraft: query,
            selectedTagIds,
            selectedContentTypes:
                contentTypes as ViewsCreateDraft['selectedContentTypes'],
            timeStartDraft: formatViewDraftDateTime(startDate),
            timeEndDraft: formatViewDraftDateTime(endDate),
        }
        this.currentInputs.onOpenViewsEditor?.({ createDraft })
    }
}
