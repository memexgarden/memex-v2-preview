import { ContentType } from '@app/common/features/page-interactions/types'
import type {
    DashboardContentScope,
    DashboardLibrarySource,
    PersistedDashboardContentScope,
} from '../../types'

export type {
    DashboardContentScope,
    DashboardLibrarySource,
    PersistedDashboardContentScope,
} from '../../types'
import type {
    ViewExpression,
    ViewExpressionOperator,
    ViewEntity,
} from '@app/common/features/views/types'

export type FilterSectionKey =
    | 'relevance'
    | 'sort'
    | 'favorites'
    | 'views'
    | 'viewMode'
    | 'searchTerms'
    | 'timeRange'
    | 'contentTypes'
    | 'domains'
    | 'namedEntities'
    | 'tags'

export type FilterSidebarGroupKey = 'library' | 'filters'

export type SearchFilterRelativeTimeRange =
    | 'all-time'
    | 'today'
    | 'last-48h'
    | 'last-30d'
    | 'last-week'
    | 'last-month'
    | 'last-year'
    | `last-${number}-${'days' | 'weeks' | 'months'}`

export type SearchFilterRelativeTimeUnit = 'days' | 'weeks' | 'months'

export function parseCustomSearchFilterRelativeTimeRange(
    range: SearchFilterRelativeTimeRange,
): { amount: number; unit: SearchFilterRelativeTimeUnit } | null {
    const match = /^last-(\d+)-(days|weeks|months)$/.exec(range)
    if (match == null) {
        return null
    }

    const amount = Number(match[1])
    if (!Number.isSafeInteger(amount) || amount < 1) {
        return null
    }

    return {
        amount,
        unit: match[2] as SearchFilterRelativeTimeUnit,
    }
}

export function buildCustomSearchFilterRelativeTimeRange(
    amount: number,
    unit: SearchFilterRelativeTimeUnit,
): SearchFilterRelativeTimeRange {
    return `last-${amount}-${unit}`
}

function getCalendarMonthLookbackStartDate(now: Date, months: number): Date {
    const tomorrow = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() + 1,
    )
    const absoluteTargetMonth = tomorrow.getMonth() - months
    const targetYear =
        tomorrow.getFullYear() + Math.floor(absoluteTargetMonth / 12)
    const targetMonth = ((absoluteTargetMonth % 12) + 12) % 12
    const lastTargetMonthDay = new Date(
        targetYear,
        targetMonth + 1,
        0,
    ).getDate()

    return new Date(
        targetYear,
        targetMonth,
        Math.min(tomorrow.getDate(), lastTargetMonthDay),
    )
}

export function isPersistedDashboardContentScope(
    scope: DashboardContentScope,
): scope is PersistedDashboardContentScope {
    return scope !== 'page'
}

const DASHBOARD_CONTENT_SCOPE_SOURCE_MAP: Record<
    DashboardContentScope,
    DashboardLibrarySource[]
> = {
    library: ['library'],
    views: ['views'],
    all: ['library', 'views'],
    page: [],
}

export function getDashboardContentScopeSources(
    scope: DashboardContentScope,
): DashboardLibrarySource[] {
    return DASHBOARD_CONTENT_SCOPE_SOURCE_MAP[scope]
}

export function getDashboardContentScopeFromSources(
    sources: DashboardLibrarySource[],
): DashboardContentScope {
    const uniqueSources = Array.from(new Set(sources))
    const hasLibrary = uniqueSources.includes('library')
    const hasViews = uniqueSources.includes('views')

    if (hasLibrary && hasViews) {
        return 'all'
    }
    if (hasViews) {
        return 'views'
    }
    return 'library'
}

export const DEFAULT_COLLAPSED_FILTER_SECTIONS: Record<
    FilterSectionKey,
    boolean
> = {
    relevance: true,
    sort: true,
    favorites: true,
    views: true,
    viewMode: true,
    searchTerms: false,
    timeRange: true,
    contentTypes: true,
    domains: true,
    namedEntities: true,
    tags: true,
}

export const DEFAULT_COLLAPSED_FILTER_GROUPS: Record<
    FilterSidebarGroupKey,
    boolean
> = {
    library: false,
    filters: false,
}

export function parsePersistedCollapsedFilterSections(
    value: unknown,
): Record<FilterSectionKey, boolean> | null {
    if (!value || typeof value !== 'object') {
        return null
    }

    const candidate = value as Partial<Record<FilterSectionKey, unknown>>

    return {
        ...DEFAULT_COLLAPSED_FILTER_SECTIONS,
        relevance:
            typeof candidate.relevance === 'boolean'
                ? candidate.relevance
                : DEFAULT_COLLAPSED_FILTER_SECTIONS.relevance,
        sort:
            typeof candidate.sort === 'boolean'
                ? candidate.sort
                : DEFAULT_COLLAPSED_FILTER_SECTIONS.sort,
        favorites:
            typeof candidate.favorites === 'boolean'
                ? candidate.favorites
                : DEFAULT_COLLAPSED_FILTER_SECTIONS.favorites,
        views:
            typeof candidate.views === 'boolean'
                ? candidate.views
                : DEFAULT_COLLAPSED_FILTER_SECTIONS.views,
        viewMode:
            typeof candidate.viewMode === 'boolean'
                ? candidate.viewMode
                : DEFAULT_COLLAPSED_FILTER_SECTIONS.viewMode,
        searchTerms:
            typeof candidate.searchTerms === 'boolean'
                ? candidate.searchTerms
                : DEFAULT_COLLAPSED_FILTER_SECTIONS.searchTerms,
        timeRange:
            typeof candidate.timeRange === 'boolean'
                ? candidate.timeRange
                : DEFAULT_COLLAPSED_FILTER_SECTIONS.timeRange,
        contentTypes:
            typeof candidate.contentTypes === 'boolean'
                ? candidate.contentTypes
                : DEFAULT_COLLAPSED_FILTER_SECTIONS.contentTypes,
        domains:
            typeof candidate.domains === 'boolean'
                ? candidate.domains
                : DEFAULT_COLLAPSED_FILTER_SECTIONS.domains,
        tags:
            typeof candidate.tags === 'boolean'
                ? candidate.tags
                : DEFAULT_COLLAPSED_FILTER_SECTIONS.tags,
    }
}

export type DashboardViewFilterScope = {
    query?: string
    tagIds: string[]
    contentTypes: ContentType[]
    excludedContentTypes: ContentType[]
    timeRange: {
        start?: number
        end?: number
    }
    filterOperators: {
        tagIds: DashboardViewFilterOperator[]
        contentTypes: DashboardViewFilterOperator[]
        timeRange: DashboardViewFilterOperator[]
    }
}

export type DashboardViewFilterOperator = ViewExpressionOperator | 'NOT'

export function getDashboardViewFilterScope(
    view: Pick<ViewEntity, 'scope'>,
): DashboardViewFilterScope {
    const scope: DashboardViewFilterScope = {
        tagIds: [],
        contentTypes: [],
        excludedContentTypes: [],
        timeRange: {},
        filterOperators: {
            tagIds: [],
            contentTypes: [],
            timeRange: [],
        },
    }
    const tagIds = new Set<string>()
    const contentTypes = new Set<ContentType>()
    const excludedContentTypes = new Set<ContentType>()
    const filterOperators = {
        tagIds: new Set<DashboardViewFilterOperator>(),
        contentTypes: new Set<DashboardViewFilterOperator>(),
        timeRange: new Set<DashboardViewFilterOperator>(),
    }

    const visit = (
        expression: ViewExpression,
        operator: DashboardViewFilterOperator = 'AND',
    ) => {
        if (expression.type === 'query') {
            scope.query = expression.text
            return
        }
        if (expression.type === 'tag') {
            tagIds.add(expression.tagId)
            filterOperators.tagIds.add(operator)
            return
        }
        if (expression.type === 'contentType') {
            if (operator === 'NOT') {
                excludedContentTypes.add(expression.contentType as ContentType)
            } else {
                contentTypes.add(expression.contentType as ContentType)
            }
            filterOperators.contentTypes.add(operator)
            return
        }
        if (expression.type === 'time') {
            scope.timeRange = {
                start: expression.start,
                end: expression.end,
            }
            filterOperators.timeRange.add(operator)
            return
        }
        if (expression.type === 'library') {
            return
        }
        if (expression.type === 'aiFilter') {
            return
        }
        if (expression.type === 'group') {
            expression.children.forEach((child) =>
                visit(child, expression.operator),
            )
            return
        }
        // Unknown nodes, including any legacy `feed` nodes, add nothing to
        // the filter scope.
        if (expression.type !== 'not') {
            return
        }
        visit(expression.child, 'NOT')
    }

    visit(view.scope.expression)

    return {
        ...scope,
        tagIds: [...tagIds],
        contentTypes: [...contentTypes],
        excludedContentTypes: [...excludedContentTypes],
        filterOperators: {
            tagIds: [...filterOperators.tagIds],
            contentTypes: [...filterOperators.contentTypes],
            timeRange: [...filterOperators.timeRange],
        },
    }
}

export function getCollapsedFilterSectionsForSelectedView(
    viewScope: DashboardViewFilterScope,
): Record<FilterSectionKey, boolean> {
    return {
        ...DEFAULT_COLLAPSED_FILTER_SECTIONS,
        searchTerms: viewScope.query
            ? false
            : DEFAULT_COLLAPSED_FILTER_SECTIONS.searchTerms,
        contentTypes:
            viewScope.contentTypes.length > 0 ||
            viewScope.excludedContentTypes.length > 0
                ? false
                : DEFAULT_COLLAPSED_FILTER_SECTIONS.contentTypes,
        tags:
            viewScope.tagIds.length > 0
                ? false
                : DEFAULT_COLLAPSED_FILTER_SECTIONS.tags,
        timeRange:
            viewScope.timeRange.start != null || viewScope.timeRange.end != null
                ? false
                : DEFAULT_COLLAPSED_FILTER_SECTIONS.timeRange,
    }
}

export const getRelativeSearchFilterTimeRange = (
    range: SearchFilterRelativeTimeRange,
): { start?: number; end?: number } => {
    if (range === 'all-time') {
        return { start: undefined, end: undefined }
    }

    const now = new Date()
    const endDate = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate(),
        23,
        59,
        59,
        999,
    )
    const startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate())
    const customRange = parseCustomSearchFilterRelativeTimeRange(range)

    if (range === 'last-48h') {
        const end = now.getTime()
        return { start: end - 48 * 60 * 60 * 1000, end }
    } else if (range === 'today') {
        // Start and end already describe the current local calendar day.
    } else if (range === 'last-week') {
        startDate.setDate(startDate.getDate() - 6)
    } else if (range === 'last-30d') {
        startDate.setDate(startDate.getDate() - 29)
    } else if (range === 'last-month') {
        return {
            start: getCalendarMonthLookbackStartDate(now, 1).getTime(),
            end: endDate.getTime(),
        }
    } else if (range === 'last-year') {
        return {
            start: getCalendarMonthLookbackStartDate(now, 12).getTime(),
            end: endDate.getTime(),
        }
    } else if (customRange?.unit === 'days') {
        startDate.setDate(startDate.getDate() - (customRange.amount - 1))
    } else if (customRange?.unit === 'weeks') {
        startDate.setDate(startDate.getDate() - (customRange.amount * 7 - 1))
    } else if (customRange?.unit === 'months') {
        return {
            start: getCalendarMonthLookbackStartDate(
                now,
                customRange.amount,
            ).getTime(),
            end: endDate.getTime(),
        }
    }

    return { start: startDate.getTime(), end: endDate.getTime() }
}

export const getVisibleDomainFilterOptions = (
    selectedDomains: string[],
    domainFilterOptions: string[],
): string[] => [
    ...selectedDomains,
    ...domainFilterOptions.filter(
        (domain) => !selectedDomains.includes(domain),
    ),
]
