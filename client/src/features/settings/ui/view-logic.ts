import {
    DEFAULT_SEARCH_RESULT_DATE_LONG_FORMAT,
    DEFAULT_SEARCH_RESULT_DATE_SHORT_FORMAT,
    SETTINGS_CONFIG,
} from '@app/common/features/users/types'
import type { SettingsLogic } from './logic'
import type { SettingsPageId } from './navigation'
import type { ExtUIContextType } from '@/ui-scripts/types'
import { type SettingsSearchItem } from './search'
import { Logic, type TaskState } from '@app/common/features/core/logic/logic'
import {
    createEmptyXDeveloperCredentials,
    X_OWN_KEY_REQUIRED_FIELDS,
    type XDeveloperCredentialInput,
} from '@app/common/features/twitter/x-developer-credentials'
import { searchSettings } from './search'
import type { TwitterSaveType } from '@app/common/features/page-interactions/constants'
import {
    applyHideScrollbars,
    observeHideScrollbars,
    readAppliedHideScrollbars,
} from '@/features/ui-scrollbars/preference'
const SEARCH_TARGET_PULSE_CLASS = 'settings-search-target-pulse'
const SEARCH_OVERLAY_ID = 'settings-search'
export interface SettingsViewLogicState {
    openSettingsSelect: string | null
    /** The trigger element of each settings select, keyed by select id; its overlay anchors to it. */
    settingsSelectElements: Record<string, HTMLButtonElement | null>
    shortDatePattern: string
    longDatePattern: string
    hideScrollbars: boolean
    saveHideScrollbarsState: TaskState
    saveHideScrollbarsError: string | null
    openRouterApiKey: string
    xDeveloperCredentials: XDeveloperCredentialInput
    /** The X full sync section with the own keys, opened by its switch. */
    isXFullSyncOpen: boolean
    /** Tells a user without own X keys that followers need full sync. */
    isXFullSyncNoticeOpen: boolean
    masterPrompt: string
    deleteAccountButtonElement: HTMLButtonElement | null
    activePage: SettingsPageId
    isCompactSearchOpen: boolean
}
/** The SettingsLogic actions that the view's handlers call. */
export type SettingsViewSettingsActions = Pick<
    SettingsLogic,
    | 'setSearchResultDateFormat'
    | 'removeAIChatOpenRouterApiKey'
    | 'removeAiRuntimeConnection'
    | 'saveXDeveloperCredentials'
    | 'removeXDeveloperCredentials'
    | 'setXIntegrationSaveTypeEnabled'
    | 'setAIChatOpenRouterApiKey'
>
export interface SettingsViewLogicDependencies {
    settingsLogic: SettingsViewSettingsActions
    settingsPlugin: Pick<
        ExtUIContextType['globalLogic']['plugins']['settings'],
        'updateSettingConfig'
    >
    initialRoute?: 'main' | 'billing'
    initialSearchQuery?: string
    setSearchQuery: (query: string) => void
    openSearchLink: (query: string) => void
    clearSearchLink: () => void
    searchLinkQuery: string | null
    searchItems: SettingsSearchItem[] | null
    overlayRegistry: {
        registerOverlay: (overlay: { id: string; close: () => void }) => void
        unregisterOverlay: (id: string) => void
    }
    shortDatePattern?: string
    longDatePattern?: string
    openRouterMaskedKey?: string
    masterPrompt?: string
    xDeveloperCredentialFieldHints?: Partial<
        Record<keyof XDeveloperCredentialInput, string | null>
    >
}
type SettingsViewLogicDeps = {
    bgModules: Pick<ExtUIContextType['bgModules'], 'settings' | 'errorHandling'>
    scrollbarShadowHost?: Element
    initialInputs: SettingsViewLogicDependencies
}
function getPageForRoute(
    route: SettingsViewLogicDependencies['initialRoute'],
): SettingsPageId {
    return route === 'billing' ? 'billing' : 'general'
}
export class SettingsViewLogic extends Logic<
    SettingsViewLogicDeps,
    SettingsViewLogicState
> {
    private get scrollbarTarget(): Element {
        return this.deps.scrollbarShadowHost ?? document.documentElement
    }
    private settingsSelectElementRefs: Record<
        string,
        (element: HTMLButtonElement | null) => void
    > = {}
    /** A stable callback ref per select id that stores the select's trigger element in state. */
    getSettingsSelectElementRef = (
        id: string,
    ): ((element: HTMLButtonElement | null) => void) =>
        (this.settingsSelectElementRefs[id] ??= (element) =>
            this.setSettingsSelectElement(id, element))
    private setSettingsSelectElement(
        id: string,
        element: HTMLButtonElement | null,
    ): void {
        const settingsSelectElements = this.state.settingsSelectElements
        if ((settingsSelectElements[id] ?? null) === element) return
        this.setState({
            settingsSelectElements: {
                ...settingsSelectElements,
                [id]: element,
            },
        })
    }
    setOpenSettingsSelect = (openSettingsSelect: string | null): void =>
        this.setState({ openSettingsSelect })
    /** Opening a settings select goes through this Logic; closing goes to its overlay, which may refuse it. */
    handleSettingsSelectOpenChange = <Details>(
        id: string,
        open: boolean,
        details: Details,
        overlay: { onOpenChange(open: boolean, details: Details): void },
    ): void => {
        if (open) this.setOpenSettingsSelect(id)
        else overlay.onOpenChange(open, details)
    }
    readonly rootRef = {
        current: null as HTMLDivElement | null,
    }
    readonly contentRef = {
        current: null as HTMLDivElement | null,
    }
    readonly categoryViewportRef = {
        current: null as HTMLDivElement | null,
    }
    scrollCategories = (direction: -1 | 1): void => {
        const viewport = this.categoryViewportRef.current
        if (!viewport) return
        viewport.scrollBy({
            left: direction * viewport.clientWidth,
            behavior: window.matchMedia('(prefers-reduced-motion: reduce)')
                .matches
                ? 'auto'
                : 'smooth',
        })
    }
    readonly searchInputRef = {
        current: null as HTMLInputElement | null,
    }
    setDeleteAccountButtonElement = (
        deleteAccountButtonElement: HTMLButtonElement | null,
    ): void => this.setState({ deleteAccountButtonElement })
    constructor(deps: SettingsViewLogicDeps) {
        const props = deps.initialInputs
        super({
            deps,
            initialState: {
                openSettingsSelect: null,
                settingsSelectElements: {},
                shortDatePattern: '',
                longDatePattern: '',
                hideScrollbars: readAppliedHideScrollbars(
                    deps.scrollbarShadowHost ??
                        globalThis.document?.documentElement,
                ),
                saveHideScrollbarsState: 'pristine',
                saveHideScrollbarsError: null,
                openRouterApiKey: '',
                xDeveloperCredentials: createEmptyXDeveloperCredentials(),
                isXFullSyncOpen: false,
                isXFullSyncNoticeOpen: false,
                masterPrompt: '',
                deleteAccountButtonElement: null,
                activePage: getPageForRoute(props.initialRoute),
                isCompactSearchOpen: false,
            },
        })
    }
    private searchOverlayRegistry:
        | SettingsViewLogicDependencies['overlayRegistry']
        | undefined
    private searchQuery = ''
    private pendingSearchTargetObserver: MutationObserver | null = null
    protected async onInitialize(): Promise<void> {
        this.registerCleanup(
            observeHideScrollbars(this.scrollbarTarget, (hideScrollbars) =>
                this.setState({ hideScrollbars }),
            ),
        )
        // The dialog popup, not the shell, holds focus after it opens or after a click on empty space, so the shortcut listens on the document.
        document.addEventListener('keydown', this.handleShortcutKeyDown)
        this.registerCleanup(() =>
            document.removeEventListener('keydown', this.handleShortcutKeyDown),
        )
        this.syncSearchOverlay(this.searchQuery)
        this.applyInputs(undefined, this.currentInputs)
    }
    setHideScrollbars = async (hidden: boolean): Promise<void> => {
        if (this.state.saveHideScrollbarsState === 'running') return
        const { scrollbarShadowHost, bgModules } = this.deps
        const previous = this.state.hideScrollbars
        this.setState({ hideScrollbars: hidden })
        applyHideScrollbars(hidden, scrollbarShadowHost)
        await this.executeTask('saveHideScrollbars', async () => {
            try {
                await this.currentInputs.settingsPlugin.updateSettingConfig(
                    SETTINGS_CONFIG.hideScrollbars.id,
                    { enabled: hidden },
                )
            } catch (error) {
                applyHideScrollbars(previous, scrollbarShadowHost)
                bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'save-hide-scrollbars',
                        errorClass: 'yellow',
                    },
                })
                throw error
            }
        })
    }
    protected async onCleanup(): Promise<void> {
        this.clearPendingSearchTargetObserver()
        this.disconnectSearchOverlay()
    }
    protected onInputsChange(previous: SettingsViewLogicDependencies): void {
        this.applyInputs(previous, this.currentInputs)
        if (
            previous.overlayRegistry !== this.currentInputs.overlayRegistry &&
            this.searchQuery
        ) {
            this.syncSearchOverlay(this.searchQuery)
        }
    }
    private clearPendingSearchTargetObserver(): void {
        this.pendingSearchTargetObserver?.disconnect()
        this.pendingSearchTargetObserver = null
    }
    private disconnectSearchOverlay(): void {
        this.searchOverlayRegistry?.unregisterOverlay(SEARCH_OVERLAY_ID)
        this.searchOverlayRegistry = undefined
    }
    private applyInputs(
        previous: SettingsViewLogicDependencies | undefined,
        next: SettingsViewLogicDependencies,
    ): void {
        if (
            previous == null ||
            previous.initialSearchQuery !== next.initialSearchQuery
        ) {
            if (next.initialSearchQuery) {
                next.openSearchLink(next.initialSearchQuery)
            }
            this.searchInputRef.current?.focus()
        }
        if (
            (previous == null || previous.initialRoute !== next.initialRoute) &&
            next.initialRoute != null
        ) {
            this.setActivePage(getPageForRoute(next.initialRoute))
        }
        if (next.searchLinkQuery != null && next.searchItems != null) {
            const [result] = searchSettings(
                next.searchLinkQuery,
                next.searchItems,
            )
            next.clearSearchLink()
            if (result) {
                this.openSearchResult(result)
            }
        }
        if (
            next.shortDatePattern != null &&
            (previous == null ||
                previous.shortDatePattern !== next.shortDatePattern ||
                previous.longDatePattern !== next.longDatePattern)
        ) {
            this.setState({
                shortDatePattern: next.shortDatePattern,
                longDatePattern: next.longDatePattern ?? '',
            })
        }
        if (
            previous == null ||
            previous.openRouterMaskedKey !== next.openRouterMaskedKey
        ) {
            this.setState({
                openRouterApiKey: next.openRouterMaskedKey ?? '',
            })
        }
        if (previous == null || previous.masterPrompt !== next.masterPrompt) {
            this.setState({
                masterPrompt: next.masterPrompt ?? '',
            })
        }
        if (
            next.xDeveloperCredentialFieldHints != null &&
            previous?.xDeveloperCredentialFieldHints !==
                next.xDeveloperCredentialFieldHints
        ) {
            this.setXDeveloperCredentials({
                ...createEmptyXDeveloperCredentials(),
                ...Object.fromEntries(
                    Object.keys(createEmptyXDeveloperCredentials()).map(
                        (field) => [
                            field,
                            next.xDeveloperCredentialFieldHints?.[
                                field as keyof XDeveloperCredentialInput
                            ] ?? '',
                        ],
                    ),
                ),
            })
        }
    }
    setShortDatePattern = (shortDatePattern: string): void =>
        this.setState({
            shortDatePattern,
        })
    setLongDatePattern = (longDatePattern: string): void =>
        this.setState({
            longDatePattern,
        })
    setOpenRouterApiKey = (openRouterApiKey: string): void =>
        this.setState({
            openRouterApiKey,
        })
    setXDeveloperCredentials = (
        xDeveloperCredentials: XDeveloperCredentialInput,
    ): void =>
        this.setState({
            xDeveloperCredentials,
        })
    setXDeveloperCredential = (
        field: keyof XDeveloperCredentialInput,
        value: string,
    ): void =>
        this.setState({
            xDeveloperCredentials: {
                ...this.state.xDeveloperCredentials,
                [field]: value,
            },
        })
    setXFullSyncOpen = (isXFullSyncOpen: boolean): void =>
        this.setState({
            isXFullSyncOpen,
        })
    /** Followers and followings need own keys; without them the switch explains how to add them. */
    setXPeopleSaveTypeEnabled = async (
        saveType: TwitterSaveType,
        enabled: boolean,
    ): Promise<void> => {
        const fieldHints = this.currentInputs.xDeveloperCredentialFieldHints
        if (
            !X_OWN_KEY_REQUIRED_FIELDS.every(
                (field) => fieldHints?.[field] != null,
            )
        ) {
            this.setState({ isXFullSyncNoticeOpen: true })
            return
        }
        await this.currentInputs.settingsLogic.setXIntegrationSaveTypeEnabled(
            saveType,
            enabled,
        )
    }
    closeXFullSyncNotice = (): void =>
        this.setState({
            isXFullSyncNoticeOpen: false,
        })
    enableXFullSyncFromNotice = (): void =>
        this.setState({
            isXFullSyncNoticeOpen: false,
            isXFullSyncOpen: true,
        })
    setMasterPrompt = (masterPrompt: string): void =>
        this.setState({
            masterPrompt,
        })
    setActivePage = (activePage: SettingsPageId): void => {
        this.clearPendingSearchTargetObserver()
        this.setState({
            activePage,
            openSettingsSelect: null,
            isCompactSearchOpen: false,
        })
        this.contentRef.current?.scrollTo({
            top: 0,
        })
    }
    setCompactSearchOpen = (isCompactSearchOpen: boolean): void =>
        this.setState({
            isCompactSearchOpen,
        })
    /** Compact search stays open while it holds a query. */
    handleSearchBlur = (searchQuery: string): void => {
        if (searchQuery.trim().length === 0) {
            this.setCompactSearchOpen(false)
        }
    }
    openCompactSearch = (): void => {
        this.setCompactSearchOpen(true)
        window.requestAnimationFrame(() => {
            this.searchInputRef.current?.focus()
            this.searchInputRef.current?.select()
        })
    }
    setSearchQuery = (query: string): void => {
        this.searchQuery = query
        this.currentInputs.setSearchQuery(query)
        this.syncSearchOverlay(query)
    }
    /** Typing and clearing change the query; pressing a result navigates instead of filling the input. */
    handleSearchValueChange = (
        query: string,
        details: { reason: string },
    ): void => {
        if (details.reason === 'item-press') {
            return
        }
        this.setSearchQuery(query)
    }
    openSearchResult = (item: SettingsSearchItem): void => {
        this.setSearchQuery('')
        this.setActivePage(item.page)
        window.requestAnimationFrame(() => this.revealSearchTarget(item.id))
    }
    /** `/` and Cmd/Ctrl+F focus the search while focus is anywhere in the settings dialog. */
    private handleShortcutKeyDown = (event: globalThis.KeyboardEvent): void => {
        const root = this.rootRef.current
        const target = event.composedPath()[0] as HTMLElement | undefined
        const scope = root?.closest('[role="dialog"]') ?? root
        if (
            event.defaultPrevented ||
            event.isComposing ||
            !target ||
            !scope?.contains(target)
        ) {
            return
        }
        const isFindShortcut =
            event.key.toLowerCase() === 'f' &&
            (event.metaKey || event.ctrlKey) &&
            !event.altKey &&
            !event.shiftKey
        const isSlashShortcut =
            event.key === '/' &&
            !event.metaKey &&
            !event.ctrlKey &&
            !event.altKey &&
            target.tagName !== 'INPUT' &&
            target.tagName !== 'TEXTAREA' &&
            !target.isContentEditable
        if (!isFindShortcut && !isSlashShortcut) {
            return
        }
        event.preventDefault()
        this.openCompactSearch()
    }

    /** While search has text, Escape clears it before it closes the settings. */
    private syncSearchOverlay(query: string): void {
        const { overlayRegistry } = this.currentInputs
        if (query.length === 0) {
            this.disconnectSearchOverlay()
            return
        }
        if (this.searchOverlayRegistry !== overlayRegistry) {
            this.disconnectSearchOverlay()
            this.searchOverlayRegistry = overlayRegistry
        }
        overlayRegistry.registerOverlay({
            id: SEARCH_OVERLAY_ID,
            close: () => this.setSearchQuery(''),
        })
    }
    private revealSearchTarget(id: string): void {
        this.clearPendingSearchTargetObserver()
        const selector = `#${CSS.escape(id)}`
        const reveal = (): boolean => {
            const target =
                this.rootRef.current?.querySelector<HTMLElement>(selector)
            if (!target) {
                return false
            }
            const prefersReducedMotion = window.matchMedia(
                '(prefers-reduced-motion: reduce)',
            ).matches
            target.scrollIntoView({
                behavior: prefersReducedMotion ? 'auto' : 'smooth',
                block: target.tagName === 'SECTION' ? 'start' : 'center',
            })
            target.focus({
                preventScroll: true,
            })
            target.classList.remove(SEARCH_TARGET_PULSE_CLASS)
            if (prefersReducedMotion) {
                return true
            }
            void target.offsetWidth
            target.classList.add(SEARCH_TARGET_PULSE_CLASS)
            target.addEventListener(
                'blur',
                () => target.classList.remove(SEARCH_TARGET_PULSE_CLASS),
                {
                    once: true,
                },
            )
            return true
        }
        if (reveal()) {
            return
        }
        const contentRoot = this.contentRef.current
        if (!contentRoot || typeof MutationObserver === 'undefined') {
            return
        }
        const observer = new MutationObserver(() => {
            if (reveal()) {
                this.clearPendingSearchTargetObserver()
            }
        })
        observer.observe(contentRoot, { childList: true, subtree: true })
        this.pendingSearchTargetObserver = observer
    }
    /** Saves the drafts, using the defaults for empty patterns. */
    saveDatePatterns = async (): Promise<void> => {
        const shortDatePattern =
            this.state.shortDatePattern.trim() ||
            DEFAULT_SEARCH_RESULT_DATE_SHORT_FORMAT
        const longDatePattern =
            this.state.longDatePattern.trim() ||
            DEFAULT_SEARCH_RESULT_DATE_LONG_FORMAT
        this.setShortDatePattern(shortDatePattern)
        this.setLongDatePattern(longDatePattern)
        await this.currentInputs.settingsLogic.setSearchResultDateFormat({
            shortDatePattern,
            longDatePattern,
        })
    }
    removeOpenRouterApiKey = async (): Promise<void> => {
        this.setOpenRouterApiKey('')
        await this.currentInputs.settingsLogic.removeAIChatOpenRouterApiKey()
    }
    /** OpenRouter is removed as an API key; other providers as runtime connections. */
    removeAiProviderConnection = (connection: {
        provider: string
        id: string
    }): void => {
        if (connection.provider === 'openrouter') {
            void this.removeOpenRouterApiKey()
        } else {
            void this.currentInputs.settingsLogic.removeAiRuntimeConnection(
                connection.id,
            )
        }
    }
    /** Focusing a field that shows the saved hint clears it for typing. */
    clearSavedXDeveloperCredentialHint = (
        field: keyof XDeveloperCredentialInput,
        savedHint: string | null,
    ): void => {
        if (
            savedHint &&
            this.state.xDeveloperCredentials[field] === savedHint
        ) {
            this.setXDeveloperCredential(field, '')
        }
    }
    /**
     * Blurring a credential field saves the changed fields once all four
     * credentials are present (typed or already stored). A field left empty
     * gets its saved hint back.
     */
    saveXDeveloperCredentialsOnBlur = async (
        field: keyof XDeveloperCredentialInput,
    ): Promise<void> => {
        const fieldHints = this.currentInputs.xDeveloperCredentialFieldHints
        const savedHint = fieldHints?.[field] ?? ''
        if (!(this.state.xDeveloperCredentials[field] ?? '').trim()) {
            this.setXDeveloperCredential(field, savedHint)
        }
        const { xDeveloperCredentials } = this.state
        const changedCredentials: XDeveloperCredentialInput = {}
        let hasAllCredentials = true
        for (const requiredField of X_OWN_KEY_REQUIRED_FIELDS) {
            const value = (xDeveloperCredentials[requiredField] ?? '').trim()
            const hint = fieldHints?.[requiredField] ?? ''
            if (!value) hasAllCredentials = false
            else if (value !== hint) changedCredentials[requiredField] = value
        }
        if (
            !hasAllCredentials ||
            Object.keys(changedCredentials).length === 0
        ) {
            return
        }
        await this.currentInputs.settingsLogic.saveXDeveloperCredentials(
            changedCredentials,
        )
    }
    removeXDeveloperCredentials = async (): Promise<void> => {
        await this.currentInputs.settingsLogic.removeXDeveloperCredentials()
        this.setXDeveloperCredentials(createEmptyXDeveloperCredentials())
    }
}
