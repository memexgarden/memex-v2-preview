import { Logic } from '@app/common/features/core/logic/logic'
import type { ReaderSidebarContent } from '@/features/reader-sidebar/types'
import type { Mode, SidebarLogic } from './sidebar-logic'
import { resolveSidebarMode } from './sidebar-mode'
import type { SidebarDisplayMode } from './sidebar-mode'
import type { SidebarLayout } from './sidebar-layout-menu-logic'
import type {
    SidebarViewLogicState,
    SidebarViewLogicInputs,
    SidebarViewLogicDependencies,
} from './view-logic-types'

const shouldMountDashboard = (
    sidebarState: SidebarLogic['state'],
    inputs: SidebarViewLogicInputs,
): boolean =>
    inputs.showContentLoadingState !== true &&
    (sidebarState.mode === 'sidebar' ||
        sidebarState.isDashboardRuntimePreloaded)

/**
 * Owns the Sidebar's view state (menus, activation intro, optimistic display
 * mode) and the footer actions. It follows the SidebarLogic through its state
 * subscription.
 */
export class SidebarViewLogic extends Logic<
    SidebarViewLogicDependencies & { initialInputs: SidebarViewLogicInputs },
    SidebarViewLogicState
> {
    readonly ribbonRef = { current: null as HTMLDivElement | null }
    readonly sidebarOverlayId = `sidebar-${Date.now()}`
    private sidebarAnimationTimer?: ReturnType<typeof setTimeout>
    private lastSidebarMode: Mode | null = null
    private lastSidebarOpenTracking: {
        isSidebarOpen: boolean
        hasSidebarBeenOpened: boolean
    } | null = null
    private stopListeningToEvents?: () => void

    constructor(
        deps: SidebarViewLogicDependencies & {
            initialInputs: SidebarViewLogicInputs
        },
    ) {
        const props = deps.initialInputs

        super({
            deps,
            initialState: {
                isMoreMenuOpen: false,
                isSidebarMenuOpen: false,
                menuTriggerViewportY: null,
                isToolsSheetOpen: false,
                hasMountedSidebarMenuOverlay: false,
                hasDismissedActivationIntro: false,
                dismissedUpdateVersion: null,
                // The optimistic mode is cleared on mount and whenever the
                // configured or default mode changes.
                optimisticSidebarMode: null,
                suppressSaveDeleteHover: false,
                isAutoHighlightColorPickerOpen: false,
                hasMountedDashboard: shouldMountDashboard(
                    deps.sidebarLogic.state,
                    props,
                ),
                currentPostHasVideo: false,
                previousSidebarOpen: null,
                ribbonAddTagsElement: null,
                sidebarMenuButtonElement: null,
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        const { sidebarLogic } = this.deps
        this.registerCleanup(
            sidebarLogic.subscribe(() => this.handleSidebarStateChange()),
        )
        this.listenToEvents()
        this.handleSidebarStateChange()
    }

    dismissUpdateVersion = (dismissedUpdateVersion: string): void =>
        this.setState({ dismissedUpdateVersion })

    protected onInputsChange(previous: SidebarViewLogicInputs): void {
        const current = this.currentInputs
        if (
            (previous.defaultSidebarMode ?? 'overlay') !==
                (current.defaultSidebarMode ?? 'overlay') ||
            previous.configuredSidebarMode !== current.configuredSidebarMode
        ) {
            this.clearOptimisticSidebarMode()
        }
        if (
            previous.showContentLoadingState !==
                current.showContentLoadingState &&
            current.showContentLoadingState !== true
        ) {
            this.syncDashboardMount()
        }
        if (
            previous.shouldShowActivationIntro !==
            current.shouldShowActivationIntro
        ) {
            this.syncActivationIntroDismissal()
        }
        if (
            previous.useMobileActionBarLayout !==
            current.useMobileActionBarLayout
        ) {
            this.syncSidebarOpenTracking()
        }
        if (previous.events !== current.events) {
            this.listenToEvents()
        }
    }

    protected async onCleanup(): Promise<void> {
        if (this.sidebarAnimationTimer) {
            clearTimeout(this.sidebarAnimationTimer)
        }
    }

    private listenToEvents(): void {
        this.stopListeningToEvents?.()
        this.stopListeningToEvents = this.listen(
            this.currentInputs.events,
            (event) => {
                if (event.type === 'sidebarMenuOpenRequested') {
                    this.closeTagPickerBeforeRoute()
                    this.setSidebarMenuOpen(true, event.triggerViewportY)
                    return
                }
                if (
                    event.type !== 'dashboardSidebarDisplayModeToggleRequested'
                ) {
                    return
                }

                this.setOptimisticSidebarMode(
                    this.getSidebarMode() === 'overlay'
                        ? 'sideBySide'
                        : 'overlay',
                )
            },
        )
    }

    private getSidebarMode(): SidebarDisplayMode {
        const inputs = this.currentInputs
        return resolveSidebarMode({
            shouldUseSideBySideMobileBrowserLayout:
                inputs.shouldUseSideBySideMobileBrowserLayout,
            useMobileActionBarLayout: inputs.useMobileActionBarLayout,
            optimisticSidebarMode: this.state.optimisticSidebarMode,
            defaultSidebarMode: inputs.defaultSidebarMode,
            configuredSidebarMode: inputs.configuredSidebarMode,
        })
    }

    private handleSidebarStateChange(): void {
        const { mode } = this.deps.sidebarLogic.state
        if (mode !== this.lastSidebarMode) {
            this.lastSidebarMode = mode
            if (mode !== 'sidebar' && mode !== 'ribbon') {
                this.setSidebarMenuOpen(false)
            }
            this.syncActivationIntroDismissal()
        }
        this.syncSidebarOpenTracking()
        this.syncDashboardMount()
    }

    /** The Dashboard mounts the first time the sidebar opens or preloads it, then stays mounted. */
    private syncDashboardMount(): void {
        if (
            !this.state.hasMountedDashboard &&
            shouldMountDashboard(
                this.deps.sidebarLogic.state,
                this.currentInputs,
            )
        ) {
            this.setState({ hasMountedDashboard: true })
        }
    }

    private syncActivationIntroDismissal(): void {
        if (!this.currentInputs.shouldShowActivationIntro) {
            this.setActivationIntroDismissed(false)
            return
        }
        if (this.deps.sidebarLogic.state.mode !== 'default') {
            this.setActivationIntroDismissed(true)
        }
    }

    private syncSidebarOpenTracking(): void {
        const sidebarState = this.deps.sidebarLogic.state
        const isSidebarOpen =
            sidebarState.mode === 'sidebar' ||
            (this.currentInputs.useMobileActionBarLayout &&
                sidebarState.isTagPickerOpen)
        const { hasSidebarBeenOpened } = sidebarState
        const last = this.lastSidebarOpenTracking
        if (
            last?.isSidebarOpen === isSidebarOpen &&
            last.hasSidebarBeenOpened === hasSidebarBeenOpened
        ) {
            return
        }
        this.lastSidebarOpenTracking = { isSidebarOpen, hasSidebarBeenOpened }
        this.markSidebarOpen(isSidebarOpen, hasSidebarBeenOpened)
    }

    /** Callback refs: the render anchors overlays to these elements. */
    setRibbonAddTagsElement = (element: HTMLButtonElement | null): void =>
        this.setState({ ribbonAddTagsElement: element })

    setSidebarMenuButtonElement = (element: HTMLButtonElement | null): void =>
        this.setState({ sidebarMenuButtonElement: element })

    setMoreMenuOpen = (isMoreMenuOpen: boolean): void =>
        this.setState({ isMoreMenuOpen })

    toggleMoreMenu = (): void =>
        this.setMoreMenuOpen(!this.state.isMoreMenuOpen)

    setSidebarMenuOpen = (
        isSidebarMenuOpen: boolean,
        triggerViewportY: number | null = null,
    ): void => {
        const wasOpen = this.state.isSidebarMenuOpen
        this.setState({
            isSidebarMenuOpen,
            menuTriggerViewportY: isSidebarMenuOpen ? triggerViewportY : null,
            ...(isSidebarMenuOpen
                ? { hasMountedSidebarMenuOverlay: true }
                : {}),
        })
        if (isSidebarMenuOpen && !wasOpen) {
            this.deps.sidebarLogic.cancelRibbonClose()
        }
    }

    toggleSidebarMenu = (triggerViewportY?: number | null): void =>
        this.setSidebarMenuOpen(!this.state.isSidebarMenuOpen, triggerViewportY)

    closeToolsSheet = (): void => this.setState({ isToolsSheetOpen: false })

    toggleToolsSheet = (): void => {
        if (this.state.isToolsSheetOpen) {
            this.closeToolsSheet()
            return
        }
        this.closeSheetsForTools()
        this.setState({ isToolsSheetOpen: true })
    }

    private closeSheetsForTools(): void {
        this.setSidebarMenuOpen(false)
        this.setMoreMenuOpen(false)
        if (this.deps.sidebarLogic.state.isTagPickerOpen) {
            this.closeTagPickerForMobileSidebar()
        } else if (this.deps.sidebarLogic.state.mode === 'sidebar') {
            void this.deps.sidebarLogic.setMode('default')
        }
    }

    setActivationIntroDismissed = (
        hasDismissedActivationIntro: boolean,
    ): void => this.setState({ hasDismissedActivationIntro })

    dismissActivationIntro = (): void => {
        if (!this.currentInputs.shouldShowActivationIntro) {
            return
        }

        this.setActivationIntroDismissed(true)
    }

    openActionRibbon = (): void => {
        this.dismissActivationIntro()
        void this.deps.sidebarLogic.setMode('ribbon')
    }

    handleActivationIntroPointerMove = (
        event: MouseEvent,
        triggerSize: 'small' | 'medium' | 'large',
        triggerPosition: 'top' | 'bottom',
    ): void => {
        const triggerZoneSize =
            triggerSize === 'small' ? 36 : triggerSize === 'large' ? 52 : 44
        const withinTriggerZoneX =
            event.clientX >= window.innerWidth - triggerZoneSize
        const withinTriggerZoneY =
            triggerPosition === 'bottom'
                ? event.clientY >= window.innerHeight - triggerZoneSize
                : event.clientY <= triggerZoneSize

        if (withinTriggerZoneX && withinTriggerZoneY) {
            this.dismissActivationIntro()
            if (this.deps.sidebarLogic.state.mode === 'default') {
                void this.deps.sidebarLogic.setMode('ribbon')
            }
        }
    }

    handleRibbonMouseEnter = (): void => {
        this.dismissActivationIntro()
        this.deps.sidebarLogic.cancelRibbonClose()
    }

    handleRibbonMouseLeave = (): void => {
        if (
            this.state.isSidebarMenuOpen ||
            this.deps.sidebarLogic.state.isActionRibbonDragging
        ) {
            return
        }
        this.deps.sidebarLogic.scheduleRibbonClose()
    }

    setOptimisticSidebarMode = (
        optimisticSidebarMode: SidebarViewLogicState['optimisticSidebarMode'],
    ): void => this.setState({ optimisticSidebarMode })

    clearOptimisticSidebarMode = (): void => this.setOptimisticSidebarMode(null)

    setSuppressSaveDeleteHover = (suppressSaveDeleteHover: boolean): void =>
        this.setState({ suppressSaveDeleteHover })

    setAutoHighlightColorPickerOpen = (
        isAutoHighlightColorPickerOpen: boolean,
    ): void => this.setState({ isAutoHighlightColorPickerOpen })

    toggleAutoHighlightColorPicker = (): void =>
        this.setAutoHighlightColorPickerOpen(
            !this.state.isAutoHighlightColorPickerOpen,
        )

    selectAutoHighlightColor = (colorId: number): void => {
        this.setAutoHighlightColorPickerOpen(false)
        void this.deps.sidebarLogic.setDefaultHighlightColor(colorId)
    }

    setCurrentPostHasVideo = (currentPostHasVideo: boolean): void => {
        if (this.state.currentPostHasVideo !== currentPostHasVideo) {
            this.setState({ currentPostHasVideo })
        }
    }

    private markSidebarOpen(
        isSidebarOpen: boolean,
        hasSidebarBeenOpened: boolean,
    ): void {
        if (!hasSidebarBeenOpened) return
        if (this.state.previousSidebarOpen === null) {
            this.setState({ previousSidebarOpen: isSidebarOpen })
            return
        }
        if (this.state.previousSidebarOpen === isSidebarOpen) return
        if (this.sidebarAnimationTimer) {
            clearTimeout(this.sidebarAnimationTimer)
        }
        this.sidebarAnimationTimer = setTimeout(
            () => {
                this.setState({ previousSidebarOpen: isSidebarOpen })
                this.sidebarAnimationTimer = undefined
            },
            isSidebarOpen ? 250 : 200,
        )
    }

    closeSidebarOverlay = (): void => {
        if (this.deps.sidebarLogic.state.isTagPickerOpen) {
            this.closeTagPickerForMobileSidebar()
        } else {
            void this.deps.sidebarLogic.setMode('default')
        }
    }

    closeTagPickerForMobileSidebar = (): void => {
        const { sidebarLogic } = this.deps
        sidebarLogic.closeTagPicker()
        if (this.currentInputs.useMobileActionBarLayout) {
            this.setSidebarMenuOpen(false)
            void sidebarLogic.setMode('default')
        }
    }

    openTagPickerFromFooter = (shiftKey: boolean): void => {
        const { sidebarLogic } = this.deps
        if (shiftKey) {
            sidebarLogic.openAutoTaggingManager()
            return
        }

        if (sidebarLogic.state.isTagPickerOpen) {
            this.closeTagPickerForMobileSidebar()
            return
        }
        this.setSidebarMenuOpen(false)
        void sidebarLogic.openTagPicker()
        if (this.currentInputs.useMobileActionBarLayout) {
            void sidebarLogic.setMode('sidebar')
        }
    }

    /** Floating applies to Ask AI; the other two layouts are the docked sidebar's display modes. */
    selectSidebarLayout = (layout: SidebarLayout): void => {
        const { sidebarLogic } = this.deps
        this.closeTagPickerBeforeRoute()
        void sidebarLogic.setAskAiDisplay(
            layout === 'floating' ? 'floating' : 'sidebar',
        )
        if (layout === 'floating') return
        this.setOptimisticSidebarMode(layout)
        void sidebarLogic.setDisplayMode(layout)
    }

    private closeTagPickerBeforeRoute(): void {
        if (this.deps.sidebarLogic.state.isTagPickerOpen) {
            this.deps.sidebarLogic.closeTagPicker()
        }
    }

    private emitSearchRouteOpen(shiftKey: boolean): void {
        if (shiftKey) {
            void this.deps.sidebarLogic.openDashboard()
            return
        }

        this.currentInputs.events.emitDetached({
            type: 'sidebarOpen',
            route: 'search',
            mode: 'sidebar',
            forceOpen: true,
            queryMode: 'search',
        })
    }

    openAskFromFooter = (shiftKey: boolean): void => {
        this.closeTagPickerBeforeRoute()
        this.setSidebarMenuOpen(false)
        const openSummary = this.currentInputs.phoneShellAdapter?.openSummary
        if (openSummary) {
            // This sidebar belongs to one content item, and a summary request replaces its open chat or draft.
            if (this.deps.sidebarLogic.state.visitedTabs.has('agent-chat')) {
                this.currentInputs.events.emitDetached({
                    type: 'sidebarOpen',
                    route: 'agent-chat',
                    mode: 'sidebar',
                    forceOpen: true,
                })
                return
            }
            openSummary()
            return
        }
        this.deps.sidebarLogic.openAskAI({ shiftKey })
    }

    openSearchFromFooter = (shiftKey: boolean): void => {
        if (shiftKey) {
            this.emitSearchRouteOpen(shiftKey)
            return
        }

        this.closeTagPickerBeforeRoute()
        this.setSidebarMenuOpen(false)
        this.emitSearchRouteOpen(shiftKey)
    }

    openNotesFromFooter = (): void => {
        this.closeTagPickerBeforeRoute()
        this.setSidebarMenuOpen(false)
        const { phoneShellAdapter } = this.currentInputs
        if (phoneShellAdapter?.openNotes != null) {
            phoneShellAdapter.openNotes()
            return
        }
        this.currentInputs.events.emitDetached({
            type: 'sidebarOpen',
            route: 'notes',
            mode: 'sidebar',
            forceOpen: true,
        })
    }

    openSettingsFromMenu = (): void => {
        this.closeTagPickerBeforeRoute()
        this.setMoreMenuOpen(false)
        this.setSidebarMenuOpen(false)

        this.currentInputs.events.emitDetached({
            type: 'sidebarOpen',
            route: 'settings',
        })
    }

    openReaderFromFooter = (
        readerContent: ReaderSidebarContent | undefined,
    ): void => {
        this.closeTagPickerBeforeRoute()
        this.currentInputs.events.emitDetached({
            type: 'sidebarOpen',
            route: 'transcript',
            mode: 'sidebar',
            forceOpen: true,
            readerContent,
        })
    }

    handleSavePageClick = (params: {
        shiftKey: boolean
        isPageSaved: boolean
        isDeletePendingForCurrentPage: boolean
    }): void => {
        const { sidebarLogic } = this.deps
        if (params.shiftKey && !params.isDeletePendingForCurrentPage) {
            sidebarLogic.showCurrentWindowTabImportOverlay()
            return
        }

        if (!params.isPageSaved) {
            this.setSuppressSaveDeleteHover(true)
            void sidebarLogic.savePage()
            return
        }

        if (this.state.suppressSaveDeleteHover) {
            return
        }

        if (params.isDeletePendingForCurrentPage) {
            sidebarLogic.showDeletePageConfirmation()
            return
        }

        if (sidebarLogic.stageCurrentPageDelete()) {
            sidebarLogic.showDeletePageConfirmation()
        }
    }

    toggleMoreMenuOrCloseSidebar = (): void => {
        if (this.deps.sidebarLogic.state.mode === 'sidebar') {
            void this.deps.sidebarLogic.setMode('default')
        } else {
            this.toggleMoreMenu()
        }
    }

    hideForSession = (): void => {
        this.deps.mobileActionSidebarBridge.postVisibility(
            false,
            'user-preference',
        )
        void this.deps.sidebarLogic.setMode('hidden')
    }

    toggleMobileActionSidebarFromTopBar = (
        isMobileBrowserSidebarHidden: boolean,
    ): void => {
        this.deps.mobileActionSidebarBridge.postVisibility(
            isMobileBrowserSidebarHidden,
            'user-preference',
        )
        void this.deps.sidebarLogic.setMode(
            isMobileBrowserSidebarHidden
                ? this.currentInputs.shouldUseSideBySideMobileBrowserLayout
                    ? 'sidebar'
                    : 'default'
                : 'hidden',
        )
    }

    handleDashboardSidebarRouteActivated = (): void => {
        if (this.currentInputs.useMobileActionBarLayout) {
            void this.deps.sidebarLogic.setMode('sidebar', { force: true })
        }
    }

    handleDashboardSidebarRouteClosed = (): void => {
        if (this.currentInputs.useMobileActionBarLayout) {
            void this.deps.sidebarLogic.setMode('default')
        }
    }
}
