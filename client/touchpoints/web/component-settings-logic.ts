import { SETTINGS_CONFIG } from '@app/common/features/users/types'
import { toastManager } from '@/features/core/ui/coss/toast'
import { Logic } from '@app/common/features/core/logic/logic'
import {
    SEARCH_PERFORMANCE_MODES,
    SEARCH_PERFORMANCE_SPEED_ACTIONS,
    SEARCH_PERFORMANCE_SPEED_PERIODS,
} from '@app/common/features/search/performance-types'
import {
    getVisibleSettingsNavGroups,
    type SettingsPageId,
} from '@/features/settings/ui/navigation'
import {
    searchSettings,
    type SettingsSearchItem,
} from '@/features/settings/ui/search'
import { sampleActivity } from './component-activity'

const items: SettingsSearchItem[] = [
    {
        id: 'settings-hide-scrollbars',
        page: 'appearance',
        title: 'Hide scrollbars',
    },
    {
        id: 'settings-highlight-colors',
        page: 'appearance',
        title: 'Highlight colors',
    },
    {
        id: 'settings-date-format',
        page: 'appearance',
        title: 'Search result date format',
    },
    { id: 'keys', page: 'shortcuts', title: 'Keyboard shortcuts' },
    { id: 'blocked', page: 'in-page', title: 'Blocklist' },
    { id: 'save', page: 'integrations', title: 'X bookmarks and likes' },
    { id: 'recent', page: 'activity', title: 'Saved items' },
]
export const groups = getVisibleSettingsNavGroups(items)
const initial = {
    activePage: 'appearance' as SettingsPageId,
    isCompactSearchOpen: false,
    query: '',
    results: [] as SettingsSearchItem[],
    hideScrollbars: false,
    saveHideScrollbarsState: 'pristine' as const,
    settings: SETTINGS_CONFIG,
    ...SETTINGS_CONFIG.searchResultDateFormat.config,
    bookmark: true,
    like: false,
    blocked: [
        'example.org',
        'https://example.com/articles/design/guide-to-accessible-validation-messages-and-form-labels',
    ],
    shortcut: ['alt', 'h'] as [string, string],
    activity: {
        ...sampleActivity,
        recentSearches: sampleActivity.recentSearches.slice(0, 1),
        hasMoreRecentSearches: true,
    },
}
export class SettingsExamplesLogic extends Logic<object, typeof initial> {
    constructor(deps: object) {
        super({ deps, initialState: initial })
    }
    readonly rootRef = { current: null as HTMLDivElement | null }
    readonly searchInputRef = { current: null as HTMLInputElement | null }
    readonly contentRef = { current: null as HTMLDivElement | null }
    readonly categoryViewportRef = { current: null as HTMLDivElement | null }
    scrollCategories = (direction: -1 | 1) => {
        const viewport = this.categoryViewportRef.current
        if (viewport)
            viewport.scrollBy({ left: direction * viewport.clientWidth })
    }
    setCompactSearchOpen = (isCompactSearchOpen: boolean) =>
        this.setState({ isCompactSearchOpen })
    handleSearchBlur = (query: string) => {
        if (!query.trim()) this.setCompactSearchOpen(false)
    }
    handleSearchValueChange = (query: string, details: { reason: string }) => {
        if (details.reason !== 'item-press')
            this.setState({ query, results: searchSettings(query, items) })
    }
    setActivePage = (activePage: SettingsPageId) => {
        this.setState({
            activePage,
            isCompactSearchOpen: false,
            query: '',
            results: [],
        })
        this.contentRef.current?.scrollTo({ top: 0 })
    }
    openSearchResult = (item: SettingsSearchItem) => {
        this.setActivePage(item.page)
        requestAnimationFrame(() => {
            const viewport = this.contentRef.current
            const target = viewport?.querySelector('#' + item.id)
            if (viewport && target)
                viewport.scrollBy({
                    top:
                        target.getBoundingClientRect().top -
                        viewport.getBoundingClientRect().top,
                })
        })
    }
    setHideScrollbars = (hideScrollbars: boolean) => {
        this.setState({ hideScrollbars })
        return Promise.resolve()
    }
    setShortDatePattern = (shortDatePattern: string) =>
        this.setState({ shortDatePattern })
    setLongDatePattern = (longDatePattern: string) =>
        this.setState({ longDatePattern })
    saveDatePatterns = () => {
        const { settings, shortDatePattern, longDatePattern } = this.state
        this.setState({
            settings: {
                ...settings,
                searchResultDateFormat: {
                    ...settings.searchResultDateFormat,
                    config: { shortDatePattern, longDatePattern },
                },
            },
        })
        toastManager.add({ title: 'Preview updated', type: 'success' })
        return Promise.resolve()
    }
    setDefaultHighlightColor = (id: string) => {
        const { settings } = this.state
        this.setState({
            settings: {
                ...settings,
                highlightColors: {
                    ...settings.highlightColors,
                    localConfig: { defaultColor: Number(id) },
                },
            },
        })
        return Promise.resolve()
    }
    setHighlightColor = (id: string, value: string) => {
        const { settings } = this.state
        const { colors } = settings.highlightColors.config
        const key = Number(id)
        this.setState({
            settings: {
                ...settings,
                highlightColors: {
                    ...settings.highlightColors,
                    config: {
                        colors: { ...colors, [key]: { ...colors[key], value } },
                    },
                },
            },
        })
        return Promise.resolve()
    }
    saveHighlightColor = this.setHighlightColor
    setBookmark = (bookmark: boolean) => this.setState({ bookmark })
    setLike = (like: boolean) => this.setState({ like })
    setBlocked = (blocked: string[]) => this.setState({ blocked })
    setShortcut = (shortcut: [string, string]) => {
        this.setState({ shortcut })
        return Promise.resolve()
    }
    showMore = () =>
        this.setState({
            activity: {
                ...this.state.activity,
                recentSearches: sampleActivity.recentSearches,
                hasMoreRecentSearches: false,
            },
        })
    setMode = (value: unknown) => {
        const speedMode = SEARCH_PERFORMANCE_MODES.find(
            (mode) => mode === value,
        )
        if (speedMode)
            this.setState({ activity: { ...this.state.activity, speedMode } })
    }
    setPeriod = (values: readonly unknown[]) => {
        const speedPeriod = SEARCH_PERFORMANCE_SPEED_PERIODS.find(
            (period) => period === values[0],
        )
        if (speedPeriod)
            this.setState({ activity: { ...this.state.activity, speedPeriod } })
    }
    setAction = (value: unknown) => {
        const speedAction = SEARCH_PERFORMANCE_SPEED_ACTIONS.find(
            (action) => action === value,
        )
        if (speedAction)
            this.setState({ activity: { ...this.state.activity, speedAction } })
    }
}
