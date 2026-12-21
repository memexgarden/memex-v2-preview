import { createReader } from '@/features/core/logic/global-reader'
import { LogicPlugin } from '@app/common/features/core/logic/logic-plugin'
import type { TagEntity } from '@app/common/features/page-interactions/types'
import type {
    ListViewsOutput,
    ViewListItem,
} from '@app/common/features/views/types'
import type { LibraryResourceSnapshot } from '@app/common/features/library-resources/types'
import { collectViewExpressionTagIds } from '@app/common/features/views/types'
import type { ExtUIEvent } from '@/ui-scripts/types'
import type { TaskState } from '@app/common/features/core/logic/logic'
import type { ViewsGlobalLogicPluginState, ViewsReader } from '../types'

export type { ViewsGlobalLogicPluginState } from '../types'

type ViewsPluginEvent = Extract<ExtUIEvent, { type: 'showError' }>

export interface ViewsGlobalLogicPluginDependencies {
    getTagsState(): Readonly<{ tagEntities: Record<string, TagEntity> }>
    cacheTagEntities(tagEntities: TagEntity[]): void
    loadLibraryResourcesIntoGlobalCache(options?: {
        force?: boolean
    }): Promise<LibraryResourceSnapshot>
    events: {
        emitDetached(event: ViewsPluginEvent): void
    }
}

export class ViewsGlobalLogicPlugin extends LogicPlugin<
    ViewsGlobalLogicPluginDependencies,
    ViewsGlobalLogicPluginState
> {
    private loadViewsPromise: Promise<ListViewsOutput> | null = null

    applyViewerBridgeSnapshot(
        update: Partial<ViewsGlobalLogicPluginState>,
    ): void {
        this.setState(update)
    }

    constructor(
        private readonly dependencies: ViewsGlobalLogicPluginDependencies,
    ) {
        super({
            deps: dependencies,
            initialState: {
                loadState: 'pristine',
                loadError: null,
                views: [],
            },
        })
    }

    setCachedLibraryViews(
        views: ViewListItem[],
        loadState: TaskState,
        loadError: string | null = null,
    ): void {
        this.setState({ views, loadState, loadError })
    }

    setCachedViews = (views: ViewListItem[]): void => {
        this.setState({
            loadState: 'success',
            loadError: null,
            views,
        })
    }

    private isExpectedLoggedOutLoadError(error: unknown): boolean {
        if (!(error instanceof Error)) {
            return false
        }

        return (
            error.message.includes('User is not authenticated') ||
            error.message.includes('Authentication required') ||
            error.message.includes('User ID is required')
        )
    }

    private getReferencedTagEntities(views: ViewListItem[]): TagEntity[] {
        const tagEntities = this.dependencies.getTagsState().tagEntities
        const tagIds = new Set(
            views.flatMap((view) =>
                collectViewExpressionTagIds(view.scope.expression),
            ),
        )

        return [...tagIds]
            .map((tagId) => tagEntities[tagId])
            .filter((tag): tag is TagEntity => tag != null)
    }

    private cacheReferencedTags(tagEntities: TagEntity[]): void {
        if (tagEntities.length === 0) {
            return
        }

        this.dependencies.cacheTagEntities(tagEntities)
    }

    loadViewsIntoCache = async (
        options: { force?: boolean } = {},
    ): Promise<ListViewsOutput> => {
        if (!options.force) {
            if (this.state.loadState === 'success') {
                return {
                    views: this.state.views,
                    tagEntities: this.getReferencedTagEntities(
                        this.state.views,
                    ),
                }
            }

            if (this.loadViewsPromise) {
                return this.loadViewsPromise
            }
        }

        const signal = this.signal
        const loadPromise = (async () => {
            // A reload keeps loaded views in `success` until the new ones
            // replace them.
            if (this.state.loadState !== 'success') {
                this.setState({ loadState: 'running', loadError: null })
            }

            try {
                const resources =
                    await this.dependencies.loadLibraryResourcesIntoGlobalCache(
                        options,
                    )
                const output = {
                    views: resources.views,
                    tagEntities: resources.tags,
                }
                if (signal.aborted) return output
                this.cacheReferencedTags(output.tagEntities)

                this.setState({
                    loadState: 'success',
                    loadError: null,
                    views: output.views,
                })

                return output
            } catch (error) {
                if (this.isExpectedLoggedOutLoadError(error)) {
                    // Without a user there are no views.
                    const emptyOutput = { views: [], tagEntities: [] }
                    if (signal.aborted) return emptyOutput
                    this.setState({
                        loadState: 'success',
                        loadError: null,
                        views: [],
                    })
                    return emptyOutput
                }

                if (signal.aborted) throw error
                this.setState({
                    loadState: 'error',
                    loadError:
                        error instanceof Error ? error.message : String(error),
                })
                this.dependencies.events.emitDetached({
                    type: 'showError',
                    errorCategory: 'yellow',
                    message: 'Error loading views: ' + (error as Error).message,
                })
                throw error
            }
        })()

        this.loadViewsPromise = loadPromise

        try {
            return await loadPromise
        } finally {
            if (this.loadViewsPromise === loadPromise) {
                this.loadViewsPromise = null
            }
        }
    }

    readonly reader: ViewsReader = createReader(this, {
        loadViewsIntoCache: this.loadViewsIntoCache,
        setCachedViews: this.setCachedViews,
    })
}
