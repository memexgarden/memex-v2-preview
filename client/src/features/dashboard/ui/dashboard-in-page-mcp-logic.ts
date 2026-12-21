import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import { Logic } from '@app/common/features/core/logic/logic'
import { parsePersistedContentEntityTypes } from '@app/common/features/page-interactions/content-entity-types'
import { SharedSearchScopeDefinition } from '@app/common/features/sharing/types'
import type { TagsReader } from '@/features/tag-picker/types'
import type { ViewsReader } from '@/features/views/types'
import type { DashboardDisplayContext } from '../action-bar/layout'
import {
    DashboardInPageMcpService,
    type DashboardInPageMcpHandlers,
} from '../services/in-page-mcp-service'
import type { DashboardInnerProps } from '../types'
import type { DashboardRouteOpenersLogic } from './dashboard-route-openers-logic'
import type { DashboardSearchNavigationLogic } from './dashboard-search-navigation-logic'

export interface DashboardInPageMcpInputs {
    errorHandling: DashboardInnerProps['bgModules']['errorHandling']
    dashboardContext: DashboardDisplayContext
    openSearchRoute: DashboardSearchNavigationLogic['openSearchRoute']
    setSearchDefinitionSeed: DashboardSearchNavigationLogic['setSearchDefinitionSeed']
    openSettingsRoute: DashboardRouteOpenersLogic['openSettingsRoute']
}

interface DashboardInPageMcpDeps {
    logger: LoggerServiceInterface
    initialInputs: DashboardInPageMcpInputs
    tags: TagsReader
    views: ViewsReader
}

/**
 * Serves the dashboard's in-page MCP tools on the page: search, select a view,
 * and open the dashboard routes.
 */
export class DashboardInPageMcpLogic extends Logic<
    DashboardInPageMcpDeps,
    Record<string, never>
> {
    private unmountService: (() => void) | null = null

    constructor(deps: DashboardInPageMcpDeps) {
        super({ deps, initialState: {} })
    }

    protected async onInitialize(): Promise<void> {
        this.mountService()
    }

    protected onInputsChange(previous: DashboardInPageMcpInputs): void {
        if (previous.dashboardContext !== this.currentInputs.dashboardContext) {
            this.mountService()
        }
    }

    protected async onCleanup(): Promise<void> {
        this.unmountService?.()
        this.unmountService = null
    }

    private mountService(): void {
        this.unmountService?.()
        this.unmountService = null
        if (
            this.currentInputs.dashboardContext !== 'dashboard' ||
            typeof window === 'undefined' ||
            typeof document === 'undefined'
        ) {
            return
        }
        const handlers: DashboardInPageMcpHandlers = {
            search: (input) => this.getHandlers().search(input),
            selectView: (input) => this.getHandlers().selectView(input),
            openViews: () => this.getHandlers().openViews(),
            openSettings: () => this.getHandlers().openSettings(),
        }
        const service = new DashboardInPageMcpService({
            logger: this.deps.logger,
            document,
            window,
            handlers,
        })
        void service.mount().catch((error) => {
            this.currentInputs.errorHandling.events.emitDetached({
                type: 'captureError',
                error,
                options: {
                    context: 'Failed to register dashboard MCP tools',
                    errorClass: 'yellow',
                },
            })
        })
        this.unmountService = () => service.unmount()
    }

    private getHandlers(): DashboardInPageMcpHandlers {
        const { openSearchRoute, setSearchDefinitionSeed, openSettingsRoute } =
            this.currentInputs
        return {
            search: (input) => {
                const forbiddenIdentifierKeys = [
                    'contentEntityIds',
                    'namedEntityIds',
                    'searchSessionId',
                    'tag_ids',
                    'viewIds',
                ]
                const suppliedIdentifierKey = forbiddenIdentifierKeys.find(
                    (key) => input[key] != null,
                )
                if (suppliedIdentifierKey != null) {
                    throw new Error(
                        `${suppliedIdentifierKey} is not accepted by the dashboard UI target; use visible names and filters`,
                    )
                }
                const query =
                    typeof input.query === 'string'
                        ? input.query.trim() || undefined
                        : undefined
                const tagNames = (() => {
                    if (Array.isArray(input.tags)) {
                        return input.tags.map((tag) => {
                            if (typeof tag !== 'string' || !tag.trim()) {
                                throw new Error(
                                    'tags must contain visible tag names',
                                )
                            }
                            return tag.trim()
                        })
                    }
                    if (typeof input.tag === 'string') {
                        return input.tag
                            .split(/[\s,]+/)
                            .map((tag) => tag.trim())
                            .filter(Boolean)
                    }
                    return []
                })()
                const availableTags = Object.values(
                    this.deps.tags.state.tagEntities,
                )
                const tagIds = tagNames.map((tagName) => {
                    const matches = availableTags.filter(
                        (tag) =>
                            tag.name.localeCompare(tagName, undefined, {
                                sensitivity: 'accent',
                            }) === 0,
                    )
                    if (matches.length !== 1) {
                        throw new Error(
                            matches.length === 0
                                ? `No visible tag named "${tagName}" exists`
                                : `More than one visible tag is named "${tagName}"`,
                        )
                    }
                    return matches[0].id
                })
                const contentTypes = Array.isArray(input.contentTypes)
                    ? parsePersistedContentEntityTypes({
                          values: input.contentTypes,
                      })
                    : []
                const parseDate = (value: unknown, fieldName: string) => {
                    if (value == null) {
                        return undefined
                    }
                    if (typeof value !== 'string') {
                        throw new Error(
                            `${fieldName} must be an ISO date string`,
                        )
                    }
                    const timestamp = Date.parse(value)
                    if (!Number.isFinite(timestamp)) {
                        throw new Error(`${fieldName} must be a valid date`)
                    }
                    return timestamp
                }
                const start = parseDate(input.dateFrom, 'dateFrom')
                const end = parseDate(input.dateTo, 'dateTo')
                const sortBy = input.sortBy
                if (
                    sortBy != null &&
                    sortBy !== 'date-asc' &&
                    sortBy !== 'date-desc'
                ) {
                    throw new Error('sortBy must be date-asc or date-desc')
                }
                const tagMatchStrategy = input.tagMatchStrategy
                if (
                    tagMatchStrategy != null &&
                    tagMatchStrategy !== 'AND' &&
                    tagMatchStrategy !== 'OR'
                ) {
                    throw new Error('tagMatchStrategy must be AND or OR')
                }
                const limit = input.limit
                if (
                    limit != null &&
                    (typeof limit !== 'number' ||
                        !Number.isInteger(limit) ||
                        limit < 1)
                ) {
                    throw new Error('limit must be a positive integer')
                }
                if (
                    input.includeNotes != null &&
                    typeof input.includeNotes !== 'boolean'
                ) {
                    throw new Error(
                        'includeNotes must be true or false for the dashboard UI target',
                    )
                }
                const definition: SharedSearchScopeDefinition = {
                    query,
                    tag_ids: tagIds.length ? tagIds : undefined,
                    tagMatchStrategy:
                        tagIds.length > 0
                            ? ((tagMatchStrategy ?? 'AND') as 'AND' | 'OR')
                            : undefined,
                    contentTypes: contentTypes.length
                        ? contentTypes
                        : undefined,
                    timeRange:
                        start != null || end != null
                            ? {
                                  start,
                                  end,
                              }
                            : undefined,
                    sortBy: sortBy as 'date-asc' | 'date-desc' | undefined,
                    limit: limit as number | undefined,
                    includeNotes: input.includeNotes as boolean | undefined,
                }
                openSearchRoute(undefined)
                setSearchDefinitionSeed(definition)
                return {
                    visibleSurface: 'search',
                    query: query ?? '',
                    filters: {
                        tags: tagNames,
                        tagMatchStrategy: definition.tagMatchStrategy,
                        contentTypes,
                        dateFrom: input.dateFrom,
                        dateTo: input.dateTo,
                        sortBy,
                        limit,
                        includeNotes: input.includeNotes,
                    },
                }
            },
            selectView: (input) => {
                if (typeof input.title !== 'string' || !input.title.trim()) {
                    throw new Error(
                        'dashboard.select_view requires the visible view title in input.title',
                    )
                }
                const title = input.title.trim()
                const matches = this.deps.views.state.views.filter(
                    (view) =>
                        view.title.localeCompare(title, undefined, {
                            sensitivity: 'accent',
                        }) === 0,
                )
                if (matches.length !== 1) {
                    throw new Error(
                        matches.length === 0
                            ? `No visible view titled "${title}" exists`
                            : `More than one visible view is titled "${title}"`,
                    )
                }
                openSearchRoute(undefined, {
                    view: matches[0],
                })
                return {
                    visibleSurface: 'search',
                    selectedView: title,
                }
            },
            openViews: () => {
                openSearchRoute()
                return {
                    visibleSurface: 'search',
                }
            },
            openSettings: () => {
                openSettingsRoute()
                return {
                    visibleSurface: 'settings',
                }
            },
        }
    }
}
