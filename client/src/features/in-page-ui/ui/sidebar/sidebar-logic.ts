import { Logic } from '@app/common/features/core/logic/logic'
import type { TaskState } from '@app/common/features/core/logic/logic'
import { LatestRequest } from '@/features/cancellation/latest-request'
import { sleep } from '@/utils/sleep'
import type { ExtUIEvent } from '@/ui-scripts/types'
import {
    ACTION_RIBBON_DROP_CLICK_SUPPRESSION_MS,
    DEFAULT_RIBBON_CLOSE_DELAY_MS,
    DEFAULT_SHORTCUT_SAVE_RIBBON_VISIBLE_MS,
    SIDEBAR_MIN_WIDTH,
    type ActionRibbonPointerEvent,
} from './sidebar-constants'
import {
    completeActionRibbonDrag,
    createActionRibbonDrag,
    mergeVisibleActionRibbonOrder,
    resetActionRibbonDragElement,
    updateActionRibbonDrag,
    type ActionRibbonDrag,
} from './action-ribbon-drag'
import { resolveOnboardingSubstepIdForAction } from '@/features/onboarding/logic-plugin/registry'
import {
    getContentEntityReferenceIds,
    type AnnotationEntity,
    type ContentEntity,
    type SelectorEntity,
} from '@app/common/features/page-interactions/types'
import { getMemexUrl } from '@/utils/memex-url-utils'
import { saveAskAiDisplayEffect } from './ask-ai-display-save'
import {
    compareNewestFirst,
    isOwnAnnotation,
} from './selector-annotation-order'
import {
    resolveCurrentContentEntity,
    resolveUserLibraryIdByAnyId,
} from '@/ui-scripts/content-entity-cache'
import {
    canCustomizeAskAI,
    getDefaultPromptTextFromTemplates,
    resolveRequestedTab,
    resolveRequestedTabFromRoute,
} from './sidebar-open-request'
import { hasShortcutSelection } from '../highlighting-tooltip/shortcut-consumers'
import { getImageUrlFromDragEvent } from './dragged-image-url'
import { ASK_INSTANT_EXECUTE_FALLBACK_PROMPT } from '@/features/dashboard/event-router'
import type {
    ActionRibbonItemId,
    SidebarModeLocalConfig,
} from '@app/common/features/users/types'
import { AUTO_MODE_STORAGE_KEY } from '@/features/in-page-ui/storage/auto-mode'
import { hasConnectedAIProvider } from '@/features/ai-runtime/ui/provider-connection-required'
import { preloadSettingsUI } from '@/features/settings/preload-ui'
import { preloadSidebarDashboard } from './dashboard-surface'
import {
    hasImageSaveRemoteInterface,
    isMobileActionSidebarRuntime,
    createSidebarInitialState,
    canSidebarFloat,
} from './logic-state'
import type { SidebarLogicState, SidebarLogicDependencies } from './logic-state'

export type Mode = 'default' | 'ribbon' | 'sidebar' | 'hidden'

export type SidebarHostLayoutUpdate = {
    displayMode: 'overlay' | 'sidepanel'
    width?: number
    sidebarMode: Mode
}

type SidebarLogicInputs = Omit<
    SidebarLogicDependencies,
    'services' | 'globalLogic' | 'bgModules' | 'storage' | 'globalState'
> & {
    /** The global page load state, subscribed by the component: a page reload disconnects the sidebar. */
    loadState: TaskState
}

export class SidebarLogic extends Logic<
    Pick<
        SidebarLogicDependencies,
        'services' | 'globalLogic' | 'bgModules' | 'storage'
    > & {
        initialInputs: SidebarLogicInputs
    },
    SidebarLogicState
> {
    private eventUnsubscribes: (() => void)[] = []
    private connected = false
    private hasConnected = false
    private connectionRequest: LatestRequest | null = null
    private connectionSignal = this.signal
    private pendingTagPickerRequest: {
        targetElement?: HTMLElement
        signal: AbortSignal
    } | null = null
    private ribbonCloseTimer: ReturnType<typeof setTimeout> | null = null
    private shortcutSaveRibbonCloseTimer: ReturnType<typeof setTimeout> | null =
        null
    private shortcutSaveRibbonRestoreMode: Extract<
        Mode,
        'default' | 'hidden'
    > | null = null
    private pendingResizeWidth: number | null = null
    private resizeAnimationFrameId: number | null = null
    private restoreResizeStyles: (() => void) | null = null
    private isSidebarDashboardReady = false
    private pendingDashboardEvents: ExtUIEvent[] = []
    private initialDashboardEventBatchId = 0
    private pendingActionRibbonOrder: ActionRibbonItemId[] | null = null
    private actionRibbonDrag: ActionRibbonDrag | null = null
    private suppressNextActionRibbonClick = false
    private actionRibbonClickSuppressionTimer: ReturnType<
        typeof setTimeout
    > | null = null
    private shouldReinitializeAfterLoad = false
    private lastNotifiedMobileActionSidebarHidden: boolean | null = null
    private lastConfiguredSidebarMode: 'sideBySide' | 'overlay' | undefined =
        undefined

    /** Set while a request to open the sidebar floating is on its way to setMode. */
    private floatNextOpen = false

    private getSidebarModeConfig():
        | Partial<SidebarModeLocalConfig>
        | undefined {
        return this.deps.globalLogic.plugins.settings.state.settings?.inpageUi?.find(
            (item) => item.id === 'sidebarMode',
        )?.localConfig as Partial<SidebarModeLocalConfig> | undefined
    }

    private getConfiguredSidebarMode(): 'sideBySide' | 'overlay' | undefined {
        return this.getSidebarModeConfig()?.mode
    }

    private syncDisplayModeFromSettings(): void {
        if (this.currentInputs.onHostLayoutUpdate) return
        const configuredMode = this.getConfiguredSidebarMode()
        if (configuredMode === this.lastConfiguredSidebarMode) {
            return
        }
        this.lastConfiguredSidebarMode = configuredMode
        const effectiveMode =
            configuredMode ?? this.currentInputs.defaultSidebarMode ?? 'overlay'
        const nextDisplayMode =
            effectiveMode === 'sideBySide' ? 'sidepanel' : 'overlay'
        if (this.state.displayMode !== nextDisplayMode) {
            this.setState({ displayMode: nextDisplayMode })
        }
    }

    private async resolveDefaultInstantExecutePrompt(): Promise<string> {
        try {
            const cachedTemplates =
                await this.deps.bgModules.promptTemplates.getCachedPromptTemplates()

            return (
                getDefaultPromptTextFromTemplates(cachedTemplates) ??
                ASK_INSTANT_EXECUTE_FALLBACK_PROMPT
            )
        } catch {
            return ASK_INSTANT_EXECUTE_FALLBACK_PROMPT
        }
    }

    async enableAutoMode(): Promise<void> {
        const enableAutoMode = (async () => {
            await this.deps.services.localStorage.setItem(
                AUTO_MODE_STORAGE_KEY,
                'true',
            )
            window.location.reload()
        })()
        await this.executeTask('enableAutoMode', async () => {
            await enableAutoMode
        })
        await enableAutoMode
    }

    constructor(
        deps: Pick<
            SidebarLogicDependencies,
            'services' | 'globalLogic' | 'bgModules' | 'storage'
        > & {
            initialInputs: SidebarLogicInputs
        },
    ) {
        super({
            deps,
            initialState: {
                ...createSidebarInitialState({
                    ...deps,
                    ...deps.initialInputs,
                }),
                enableAutoModeState: 'pristine',
                enableAutoModeError: null,
                openDashboardState: 'pristine',
                openDashboardError: null,
                savePageState: 'pristine',
                savePageError: null,
                confirmPageDeleteState: 'pristine',
                confirmPageDeleteError: null,
                toggleThemeState: 'pristine',
                toggleThemeError: null,
                openTagPickerState: 'pristine',
                openTagPickerError: null,
                saveDraggedImageState: 'pristine',
                saveDraggedImageError: null,
                setAskAiDisplayState: 'pristine',
                setAskAiDisplayError: null,
            },
        })
    }

    startActionRibbonReorder = () => {
        this.cancelRibbonClose()
        if (this.actionRibbonClickSuppressionTimer != null) {
            clearTimeout(this.actionRibbonClickSuppressionTimer)
            this.actionRibbonClickSuppressionTimer = null
        }
        this.suppressNextActionRibbonClick = true
        this.setState({ isActionRibbonDragging: true })
    }

    clickActionRibbonButton = <
        ClickEvent extends {
            preventDefault(): void
            stopPropagation(): void
        },
    >(
        event: ClickEvent,
        onClick: (event: ClickEvent) => void,
    ): void => {
        if (this.consumeActionRibbonClickSuppression()) {
            event.preventDefault()
            event.stopPropagation()
            return
        }

        event.stopPropagation()
        onClick(event)
    }

    consumeActionRibbonClickSuppression = () => {
        if (!this.suppressNextActionRibbonClick) {
            return false
        }

        this.suppressNextActionRibbonClick = false
        if (this.actionRibbonClickSuppressionTimer != null) {
            clearTimeout(this.actionRibbonClickSuppressionTimer)
            this.actionRibbonClickSuppressionTimer = null
        }
        return true
    }

    previewActionRibbonOrder = (
        currentOrder: ActionRibbonItemId[],
        visibleOrder: ActionRibbonItemId[],
    ) => {
        const nextOrder = mergeVisibleActionRibbonOrder(
            currentOrder,
            visibleOrder,
        )

        this.pendingActionRibbonOrder = nextOrder
        this.setState({ actionRibbonOrder: nextOrder })
    }

    pointerDownActionRibbonItem = (
        event: ActionRibbonPointerEvent,
        itemId: ActionRibbonItemId,
        fullOrder: ActionRibbonItemId[],
        visibleOrder: ActionRibbonItemId[],
    ) => {
        if (event.button !== 0 || this.actionRibbonDrag != null) {
            return
        }
        this.actionRibbonDrag = createActionRibbonDrag(
            event,
            itemId,
            fullOrder,
            visibleOrder,
        )
    }

    pointerMoveActionRibbonItem = (event: ActionRibbonPointerEvent) => {
        const drag = this.actionRibbonDrag
        if (drag == null || drag.pointerId !== event.pointerId) {
            return
        }
        updateActionRibbonDrag(drag, event, {
            onStartReorder: this.startActionRibbonReorder,
            onPreviewOrder: (fullOrder, visibleOrder) => {
                this.previewActionRibbonOrder(fullOrder, visibleOrder)
                return this.pendingActionRibbonOrder ?? fullOrder
            },
        })
    }

    endActionRibbonItemPointer = (event: ActionRibbonPointerEvent) => {
        const drag = this.actionRibbonDrag
        if (drag == null || drag.pointerId !== event.pointerId) {
            return
        }
        this.actionRibbonDrag = null
        if (!completeActionRibbonDrag(drag, event)) {
            return
        }
        void this.finishActionRibbonReorder()
    }

    finishActionRibbonReorder = async () => {
        this.actionRibbonClickSuppressionTimer = setTimeout(() => {
            this.suppressNextActionRibbonClick = false
            this.actionRibbonClickSuppressionTimer = null
        }, ACTION_RIBBON_DROP_CLICK_SUPPRESSION_MS)
        this.setState({ isActionRibbonDragging: false })
        const order = this.pendingActionRibbonOrder
        if (order == null) {
            return
        }

        try {
            await this.deps.bgModules.settings.updateActionRibbonOrder(order)
        } catch (error) {
            this.deps.services.logger.error(
                'Failed to persist action ribbon order',
                { error },
            )
        } finally {
            if (this.pendingActionRibbonOrder === order) {
                this.pendingActionRibbonOrder = null
                this.setState({ actionRibbonOrder: undefined })
            }
        }
    }

    openDashboard = async () => {
        const openDashboard = (async () => {
            const dashboardUrl = getMemexUrl('/dashboard')

            if (this.deps.bgModules.webExtension?.openTab) {
                await this.deps.bgModules.webExtension.openTab({
                    url: dashboardUrl,
                })
                return
            }

            window.open(dashboardUrl, '_blank', 'noopener,noreferrer')
        })()
        await this.executeTask('openDashboard', async () => {
            await openDashboard
        })
        await openDashboard
    }

    private askAIShortcut(shiftKey?: boolean) {
        if (hasShortcutSelection(this.currentInputs.events)) return

        const { mode, isFloating, tab } = this.state
        if (mode === 'sidebar' && isFloating && tab === 'agent-chat') {
            return this.setMode('default')
        }
        this.openAskAI({ shiftKey })
    }

    openAskAI = (options?: { shiftKey?: boolean }) => {
        const currentContentEntity = resolveCurrentContentEntity(
            this.deps.globalLogic.state,
        )
        const currentContentEntityId =
            resolveUserLibraryIdByAnyId(
                this.deps.globalLogic.state,
                currentContentEntity?.id,
            ) ?? currentContentEntity?.id
        const shouldCustomizeBeforeSending =
            options?.shiftKey === true &&
            canCustomizeAskAI(this.deps.globalLogic.state.user)
        const shouldInstantExecute =
            currentContentEntityId != null && !shouldCustomizeBeforeSending
        const floating = this.getSidebarModeConfig()?.askAiDisplay !== 'sidebar'

        if (currentContentEntityId != null) {
            this.currentInputs.events.emitDetached({
                type: 'sidebarOpen',
                route: 'agent-chat',
                tab: shouldCustomizeBeforeSending ? 'agent-chat' : 'summarize',
                mode: 'sidebar',
                forceOpen: true,
                floating,
                initEditor: {
                    'memex-reference': {
                        contentId: currentContentEntityId,
                    },
                },
                ...(shouldInstantExecute ? { instantExecute: true } : {}),
                ...(shouldInstantExecute
                    ? { skipIfAgentThreadExists: true }
                    : {}),
            })
            return
        }

        this.currentInputs.events.emitDetached({
            type: 'sidebarOpen',
            route: 'agent-chat',
            mode: 'sidebar',
            forceOpen: true,
            floating,
        })
    }

    /** Moves the open sidebar to the chosen display and remembers it on this device. */
    setAskAiDisplay = (display: 'floating' | 'sidebar'): Promise<void> =>
        this.executeTask('setAskAiDisplay', () => {
            const wasFloating = this.state.isFloating
            this.setState({ isFloating: display === 'floating' })
            return saveAskAiDisplayEffect(this.deps, display, () =>
                this.setState({ isFloating: wasFloating }),
            )
        })

    connect = ({ resetState = false }: { resetState?: boolean } = {}): void => {
        if (this.signal.aborted || this.connected) {
            return
        }
        this.connected = true
        this.connectionRequest = new LatestRequest(this.signal)
        this.connectionSignal = this.connectionRequest.start()
        const firstConnection = !this.hasConnected
        this.hasConnected = true
        if (firstConnection || resetState) {
            this.setState(
                createSidebarInitialState({
                    ...this.deps,
                    ...this.currentInputs,
                }),
            )
            this.lastConfiguredSidebarMode = this.getConfiguredSidebarMode()
        }
        this.deps.globalLogic.setSidebarOpen(this.state.mode === 'sidebar')
        // A host that lays out the sidebar itself (the reader) gets its layout
        // from the rendered sidebar, which knows whether it overlays the page.
        if (!this.currentInputs.onHostLayoutUpdate) {
            this.updateHostLayout(
                firstConnection || resetState
                    ? 'sidepanel'
                    : this.state.displayMode,
                this.state.width ?? SIDEBAR_MIN_WIDTH,
            )
        }
        this.setupEventListeners()
        if (firstConnection || resetState) {
            this.currentInputs.onInitialized?.()
        }
    }

    private blurActiveElement() {
        const activeEditor = this.deps.globalLogic.getActiveEditor()
        if (activeEditor) {
            activeEditor.onBlur()
        }

        if (
            this.currentInputs.shadowRoot?.activeElement instanceof HTMLElement
        ) {
            this.currentInputs.shadowRoot.activeElement.blur()
        }
    }

    protected async onInitialize(): Promise<void> {
        this.setState({ initialDashboardEventBatch: undefined })
        this.connect()
        this.syncConnectionWithLoadState()
        this.registerCleanup(
            this.deps.globalLogic.plugins.settings.subscribe(() =>
                this.syncDisplayModeFromSettings(),
            ),
        )
        this.syncDisplayModeFromSettings()
        this.registerCleanup(
            this.subscribe(() => this.notifyMobileActionSidebarHidden()),
        )
        this.notifyMobileActionSidebarHidden()
    }

    protected onInputsChange(previous: SidebarLogicInputs): void {
        const current = this.currentInputs
        if (
            previous.loadState !== current.loadState ||
            previous.suppressLoadStateReinitialize !==
                current.suppressLoadStateReinitialize
        ) {
            this.syncConnectionWithLoadState()
        }
        if (
            previous.onMobileActionSidebarHiddenChange !==
            current.onMobileActionSidebarHiddenChange
        ) {
            this.notifyMobileActionSidebarHidden({ force: true })
        } else if (previous.renderMode !== current.renderMode) {
            this.notifyMobileActionSidebarHidden()
        }
    }

    private syncConnectionWithLoadState(): void {
        if (this.currentInputs.suppressLoadStateReinitialize) {
            return
        }

        const { loadState } = this.currentInputs
        if (loadState === 'running') {
            this.shouldReinitializeAfterLoad = true
            this.disconnect()
        } else if (
            loadState === 'success' &&
            this.shouldReinitializeAfterLoad
        ) {
            this.shouldReinitializeAfterLoad = false
            this.connect({ resetState: true })
        }
    }

    private notifyMobileActionSidebarHidden({
        force = false,
    }: { force?: boolean } = {}): void {
        const isHidden =
            this.currentInputs.renderMode === 'mobile-browser' &&
            this.state.mode === 'hidden'
        if (!force && this.lastNotifiedMobileActionSidebarHidden === isHidden) {
            return
        }
        this.lastNotifiedMobileActionSidebarHidden = isHidden
        this.currentInputs.onMobileActionSidebarHiddenChange?.(isHidden)
    }

    grantAutoUpdatePermission = async (): Promise<void> => {
        try {
            await this.deps.bgModules.onboarding.requestAutoUpdatePermission()
        } catch (e) {
            if (
                e instanceof Error &&
                e.message.includes('Extension context invalidated')
            ) {
                // Ignore silently
            } else {
                throw e
            }
        }
        this.deps.globalLogic.setPermissionRequestVisible(false)
    }

    protected async onCleanup() {
        this.disconnect()
    }

    disconnect = (): void => {
        if (!this.connected) {
            return
        }
        this.connected = false
        this.connectionRequest?.cancel()
        this.connectionRequest = null
        this.pendingTagPickerRequest = null
        this.cancelRibbonClose()
        this.cancelShortcutSaveRibbonClose()
        this.cleanupResizeInteraction()
        this.isSidebarDashboardReady = false
        this.pendingDashboardEvents = []
        this.initialDashboardEventBatchId = 0
        this.setState({ initialDashboardEventBatch: undefined })
        this.pendingActionRibbonOrder = null
        if (this.actionRibbonDrag != null) {
            resetActionRibbonDragElement(this.actionRibbonDrag)
            this.actionRibbonDrag = null
        }
        this.suppressNextActionRibbonClick = false
        if (this.actionRibbonClickSuppressionTimer != null) {
            clearTimeout(this.actionRibbonClickSuppressionTimer)
            this.actionRibbonClickSuppressionTimer = null
        }
        this.deps.globalLogic.setSidebarOpen(false)
        this.updateHostLayout('overlay', SIDEBAR_MIN_WIDTH)
        for (const unsubscribe of this.eventUnsubscribes) {
            unsubscribe()
        }
        this.eventUnsubscribes = []
        document.removeEventListener(
            'dragstart',
            this.handleDocumentDragStart,
            true,
        )
        document.removeEventListener('dragend', this.clearDraggedImageUrl, true)
    }

    updateHostLayout = (
        displayMode: 'overlay' | 'sidepanel',
        width?: number,
    ) => {
        if (
            this.currentInputs.hostEnvironment === 'obsidian' ||
            this.currentInputs.hostEnvironment === 'obsidian-embed'
        ) {
            return
        }

        if (this.currentInputs.onHostLayoutUpdate) {
            this.currentInputs.onHostLayoutUpdate({
                displayMode,
                width,
                sidebarMode: this.state.mode,
            })
            return
        }

        const isSideBySide = displayMode === 'sidepanel'
        const html = document.documentElement

        if (this.state.mode === 'sidebar') {
            const existingWidth = Number.parseFloat(
                html.style.getPropertyValue('--memex-sidebar-width'),
            )
            const totalWidth =
                width ??
                this.state.width ??
                (Number.isFinite(existingWidth)
                    ? existingWidth
                    : SIDEBAR_MIN_WIDTH)
            html.style.setProperty('--memex-sidebar-width', `${totalWidth}px`)
        } else {
            html.style.removeProperty('--memex-sidebar-width')
        }

        if (isSideBySide && this.state.mode === 'sidebar') {
            html.classList.add('memex-side-by-side')
        } else {
            html.classList.remove('memex-side-by-side')
        }
    }

    private cleanupResizeInteraction = () => {
        const wasResizing = this.state.isResizing
        document.removeEventListener('mousemove', this.resize, true)
        document.removeEventListener('mouseup', this.stopResizing, true)
        document.removeEventListener('touchmove', this.resizeTouch, true)
        document.removeEventListener('touchend', this.stopResizing, true)
        document.removeEventListener('touchcancel', this.stopResizing, true)
        this.cancelPendingResizeWidth()
        this.restoreResizeStyles?.()
        this.restoreResizeStyles = null
        this.setState({ isResizing: false })
        if (wasResizing) {
            this.currentInputs.onResizeEnd?.(this.state.width)
        }
    }

    private cancelPendingResizeWidth = () => {
        if (this.resizeAnimationFrameId != null) {
            window.cancelAnimationFrame(this.resizeAnimationFrameId)
            this.resizeAnimationFrameId = null
        }
        this.pendingResizeWidth = null
    }

    private commitPendingResizeWidth = () => {
        const width = this.pendingResizeWidth
        this.pendingResizeWidth = null
        if (typeof width === 'number') {
            this.setState({ width })
        }
    }

    private flushPendingResizeWidth = () => {
        if (this.resizeAnimationFrameId != null) {
            window.cancelAnimationFrame(this.resizeAnimationFrameId)
            this.resizeAnimationFrameId = null
        }
        this.commitPendingResizeWidth()
    }

    private resizeFromClientX = (clientX: number) => {
        const minWidth = SIDEBAR_MIN_WIDTH

        const newWidth = window.innerWidth - clientX
        if (
            newWidth >= minWidth &&
            newWidth <= (this.currentInputs.maxWidth ?? 1200)
        ) {
            this.scheduleResizeWidthUpdate(newWidth)
        }
    }

    private scheduleResizeWidthUpdate = (width: number) => {
        this.pendingResizeWidth = width
        if (this.resizeAnimationFrameId != null) {
            return
        }

        this.resizeAnimationFrameId = window.requestAnimationFrame(() => {
            this.resizeAnimationFrameId = null
            this.commitPendingResizeWidth()
        })
    }

    resize = (e: MouseEvent) => {
        this.resizeFromClientX(e.clientX)
    }

    resizeTouch = (e: TouchEvent) => {
        const touch = e.touches[0] ?? e.changedTouches[0]
        if (!touch) {
            return
        }

        e.preventDefault()
        this.resizeFromClientX(touch.clientX)
    }

    stopResizing = async () => {
        this.flushPendingResizeWidth()
        const resizedWidth = this.state.width
        const shouldPersistWidth =
            this.state.isResizing && typeof resizedWidth === 'number'

        this.cleanupResizeInteraction()

        if (
            !shouldPersistWidth ||
            this.currentInputs.onHostLayoutUpdate ||
            this.deps.globalLogic.checkExtensionValidity()
        ) {
            return
        }

        await this.deps.globalLogic.plugins.settings.updateSidebarModeLocalConfig(
            {
                sidebarWidth: resizedWidth,
            },
        )
    }

    resizeFromKeyboard = (event: { key: string; preventDefault(): void }) => {
        const min = SIDEBAR_MIN_WIDTH
        const max = this.currentInputs.maxWidth ?? 1200
        const width = Math.min(
            max,
            this.state.width ?? this.currentInputs.initialWidth ?? min,
        )
        const requested: Record<string, number> = {
            ArrowLeft: width + 24,
            ArrowRight: width - 24,
            Home: min,
            End: max,
        }
        if (!Object.hasOwn(requested, event.key)) return
        event.preventDefault()
        const next = Math.min(max, Math.max(min, requested[event.key]))
        if (next === width) return
        this.currentInputs.onResizeStart?.()
        this.setState({ width: next })
        this.currentInputs.onResizeEnd?.(next)
    }

    startResizing = () => {
        if (this.state.isResizing) {
            return
        }

        document.addEventListener('mousemove', this.resize, true)
        document.addEventListener('mouseup', this.stopResizing, true)
        document.addEventListener('touchmove', this.resizeTouch, {
            capture: true,
            passive: false,
        })
        document.addEventListener('touchend', this.stopResizing, true)
        document.addEventListener('touchcancel', this.stopResizing, true)
        this.currentInputs.onResizeStart?.()
        const bodyStyle = document.body.style
        const previousStyles = ['cursor', 'user-select'].map((property) => ({
            property,
            value: bodyStyle.getPropertyValue(property),
            priority: bodyStyle.getPropertyPriority(property),
        }))
        this.restoreResizeStyles = () => {
            for (const { property, value, priority } of previousStyles) {
                bodyStyle.setProperty(property, value, priority)
            }
        }
        bodyStyle.cursor = 'ew-resize'
        bodyStyle.userSelect = 'none'
        this.setState({ isResizing: true })
    }

    setMode = async (
        mode: Mode,
        options?: {
            force?: boolean
            state?: Pick<SidebarLogicState, 'initialDashboardEventBatch'>
        },
    ) => {
        const wasSidebar = this.state.mode === 'sidebar'
        this.cancelRibbonClose()

        const isMobile = this.deps.globalLogic.state.isMobile
        const finalMode = mode === 'default' && isMobile ? 'ribbon' : mode
        if (finalMode === 'ribbon') {
            preloadSettingsUI(this.deps.bgModules.errorHandling)
            preloadSidebarDashboard(this.deps.bgModules.errorHandling)
        } else {
            this.cancelShortcutSaveRibbonClose()
        }

        this.setState({
            mode: finalMode,
            hasSidebarBeenOpened:
                this.state.hasSidebarBeenOpened || finalMode === 'sidebar',
            ...(finalMode === 'sidebar' && !wasSidebar
                ? { isFloating: this.floatNextOpen }
                : {}),
            ...(finalMode !== 'sidebar' && this.state.setForceOpen
                ? { setForceOpen: false }
                : {}),
            ...options?.state,
        })
        this.deps.globalLogic.setSidebarOpen(finalMode === 'sidebar')
        if (finalMode !== 'sidebar') {
            this.blurActiveElement()
            if (wasSidebar) {
                this.currentInputs.events.emitDetached({ type: 'sidebarClose' })
            }
        }
    }

    scheduleRibbonClose = () => {
        if (this.state.isAutoHighlightActive) {
            return
        }
        if (this.deps.globalLogic.state.isMobile) {
            return
        }
        this.cancelRibbonClose()

        this.ribbonCloseTimer = setTimeout(() => {
            const modeToRestore =
                this.shortcutSaveRibbonRestoreMode ?? 'default'
            if (!this.state.isTagPickerOpen && this.state.mode !== 'hidden') {
                this.setMode(modeToRestore)
            }
            this.ribbonCloseTimer = null
        }, this.currentInputs.ribbonCloseDelayMs ?? DEFAULT_RIBBON_CLOSE_DELAY_MS)
    }

    cancelRibbonClose = () => {
        if (!this.ribbonCloseTimer) {
            return
        }
        clearTimeout(this.ribbonCloseTimer)
        this.ribbonCloseTimer = null
    }

    private cancelShortcutSaveRibbonClose = () => {
        if (this.shortcutSaveRibbonCloseTimer) {
            clearTimeout(this.shortcutSaveRibbonCloseTimer)
            this.shortcutSaveRibbonCloseTimer = null
        }
        this.shortcutSaveRibbonRestoreMode = null
    }

    private revealShortcutSaveRibbon = async (previousMode: Mode) => {
        const signal = this.connectionSignal
        if (previousMode === 'sidebar' || previousMode === 'ribbon') {
            return
        }

        const restoreMode = previousMode === 'hidden' ? 'hidden' : 'default'
        this.cancelShortcutSaveRibbonClose()
        await this.setMode('ribbon')
        if (signal.aborted) {
            return
        }
        this.shortcutSaveRibbonRestoreMode = restoreMode
        this.shortcutSaveRibbonCloseTimer = setTimeout(() => {
            this.shortcutSaveRibbonCloseTimer = null

            if (this.state.mode !== 'ribbon' || this.state.isTagPickerOpen) {
                if (this.state.mode !== 'ribbon') {
                    this.shortcutSaveRibbonRestoreMode = null
                }
                return
            }

            const modeToRestore =
                this.shortcutSaveRibbonRestoreMode ?? 'default'
            this.shortcutSaveRibbonRestoreMode = null
            void this.setMode(modeToRestore)
        }, this.currentInputs.shortcutSaveRibbonVisibleMs ?? DEFAULT_SHORTCUT_SAVE_RIBBON_VISIBLE_MS)
    }

    closeRibbonImmediately = () => {
        if (this.state.isAutoHighlightActive) {
            return
        }
        this.cancelRibbonClose()

        if (this.state.isTagPickerOpen) {
            this.closeTagPicker()
            return
        }

        if (
            this.state.mode === 'ribbon' &&
            !this.deps.globalLogic.state.isMobile
        ) {
            this.setMode(this.shortcutSaveRibbonRestoreMode ?? 'default')
        }
    }

    setDisplayMode = async (mode: 'sideBySide' | 'overlay') => {
        this.lastConfiguredSidebarMode = mode
        this.setState({
            displayMode: mode === 'sideBySide' ? 'sidepanel' : 'overlay',
        })
        // Reader layout belongs to this reader, not to the extension's settings.
        if (this.currentInputs.onHostLayoutUpdate) return
        try {
            await this.deps.globalLogic.plugins.settings.updateSidebarModeLocalConfig(
                {
                    mode,
                },
            )
        } catch (error) {
            this.deps.bgModules.errorHandling.events.emitDetached({
                type: 'captureError',
                error,
                options: {
                    context: 'sidebar-set-display-mode',
                    errorClass: 'red',
                },
            })
            this.deps.globalLogic.events.emitDetached({
                type: 'showError',
                errorCategory: 'red',
                message: 'Could not save sidebar display mode.',
            })
        }
    }

    setHelpIframeOpen = (isOpen: boolean) => {
        this.setState({ isHelpIframeOpen: isOpen })
    }

    savePage = async (): Promise<boolean> => {
        const savePage = this.deps.globalLogic.savePage()
        await this.executeTask('savePage', async () => {
            await savePage
        })
        return savePage
    }

    showCurrentWindowTabImportOverlay = (): void => {
        this.deps.globalLogic.showCurrentWindowTabImportOverlay()
    }

    toggleAutoHighlightMode = (): void => {
        this.currentInputs.events.emitDetached({
            type: 'autoHighlightModeToggleRequested',
        })
    }

    setDefaultHighlightColor = async (colorId: number): Promise<void> => {
        await this.deps.globalLogic.plugins.settings.updateHighlightDefaultColorLocal(
            colorId,
        )
    }

    stageCurrentPageDelete = (): boolean => {
        return this.deps.globalLogic.stageCurrentPageDelete()
    }

    showDeletePageConfirmation = (): boolean => {
        return this.deps.globalLogic.showDeletePageConfirmation()
    }

    cancelPageDelete = (): void => {
        this.deps.globalLogic.cancelPageDelete()
    }

    confirmPageDelete = async (): Promise<boolean> => {
        const deletion = this.deps.globalLogic.confirmPageDelete()
        await this.executeTask('confirmPageDelete', async () => {
            await deletion
        })
        return deletion
    }

    toggleTheme = async () => {
        const toggle = this.deps.globalLogic.toggleColorTheme()
        await this.executeTask('toggleTheme', async () => {
            await toggle
        })
        await toggle
    }

    openTagPicker = async (options?: { targetElement?: HTMLElement }) => {
        this.pendingTagPickerRequest = {
            targetElement: options?.targetElement,
            signal: this.connectionSignal,
        }
        if (
            this.state.mode === 'default' &&
            !this.deps.globalLogic.state.isMobile
        ) {
            this.setMode('ribbon')
        }
        await this.executeTask('openTagPicker', async () => {
            await sleep(0)
            const request = this.pendingTagPickerRequest
            if (request == null || request.signal.aborted) {
                return
            }
            this.setState({
                isTagPickerOpen: true,
                tagPickerTargetElement: request.targetElement,
            })
        })
    }

    closeTagPicker = (options?: { keepRibbonOpen?: boolean }) => {
        this.pendingTagPickerRequest = null
        this.setState({
            isTagPickerOpen: false,
            tagPickerTargetElement: undefined,
        })
        if (
            !options?.keepRibbonOpen &&
            this.state.mode === 'ribbon' &&
            !this.deps.globalLogic.state.isMobile
        ) {
            this.setMode(this.shortcutSaveRibbonRestoreMode ?? 'default')
        }
    }

    openAutoTaggingManager = () => {
        this.setState({
            isAutoTaggingManagerOpen: true,
            isTagPickerOpen: false,
            tagPickerTargetElement: undefined,
        })
    }

    closeAutoTaggingManager = () => {
        this.setState({ isAutoTaggingManagerOpen: false })
    }

    private handleDocumentDragStart = (event: DragEvent) => {
        const imageUrl = getImageUrlFromDragEvent(event)
        if (!imageUrl) {
            this.clearDraggedImageUrl()
            return
        }

        this.setState({
            draggedImageUrl: imageUrl,
            isDraggedImageOverDropZone: false,
        })
    }

    clearDraggedImageUrl = () => {
        if (
            this.state.draggedImageUrl == null &&
            !this.state.isDraggedImageOverDropZone
        ) {
            return
        }

        this.setState({
            draggedImageUrl: undefined,
            isDraggedImageOverDropZone: false,
        })
    }

    setDraggedImageDropZoneOver = (isOver: boolean) => {
        if (this.state.isDraggedImageOverDropZone === isOver) {
            return
        }

        this.setState({ isDraggedImageOverDropZone: isOver })
    }

    saveDraggedImage = async (fallbackImageUrl?: string | null) => {
        const saveImage = (async () => {
            const imageUrl = this.state.draggedImageUrl ?? fallbackImageUrl
            this.clearDraggedImageUrl()

            if (!imageUrl) {
                return
            }

            const { remoteInterface } = this.deps.globalLogic
            if (!hasImageSaveRemoteInterface(remoteInterface)) {
                throw new Error(
                    'Image save is not available in this UI runtime',
                )
            }

            await remoteInterface.contextMenu.saveImage({
                imageUrl,
            })
        })()
        await this.executeTask('saveDraggedImage', async () => {
            await saveImage
        })
        await saveImage
    }

    private setupEventListeners = () => {
        const signal = this.connectionSignal
        for (const unsubscribe of this.eventUnsubscribes) {
            unsubscribe()
        }
        this.eventUnsubscribes = []
        document.addEventListener(
            'dragstart',
            this.handleDocumentDragStart,
            true,
        )
        document.addEventListener('dragend', this.clearDraggedImageUrl, true)

        this.eventUnsubscribes.push(
            this.deps.bgModules.pageInteractions.events.listen((data) => {
                switch (data.type) {
                    case 'pageInfo':
                        break
                    case 'tags':
                        break
                    default:
                        break
                }
            }),
        )

        const emitDashboardEvents = async (
            dashboardEvents: ExtUIEvent[],
            forceOpen?: boolean,
            openSidebar = true,
        ) => {
            if (signal.aborted) {
                return
            }
            if (this.state.isTagPickerOpen) {
                this.setState({ isTagPickerOpen: false })
            }

            const hasInitialEditorCommandRequest =
                !this.isSidebarDashboardReady &&
                this.state.initialDashboardEventBatch == null &&
                dashboardEvents.some((dashboardEvent) => {
                    if (dashboardEvent.type === 'dashboardMentionRequested') {
                        return (
                            dashboardEvent.target === 'agent-chat' ||
                            dashboardEvent.target === 'notes'
                        )
                    }

                    if (dashboardEvent.type === 'editorCommandRequested') {
                        const request =
                            'request' in dashboardEvent
                                ? dashboardEvent.request
                                : dashboardEvent
                        return (
                            request.target === 'agent-chat' ||
                            request.target === 'notes'
                        )
                    }

                    return false
                })

            let initialDashboardEventBatch:
                | SidebarLogicState['initialDashboardEventBatch']
                | undefined

            if (hasInitialEditorCommandRequest) {
                this.initialDashboardEventBatchId += 1
                initialDashboardEventBatch = {
                    id: this.initialDashboardEventBatchId,
                    events: dashboardEvents,
                }
            }

            if (!openSidebar) {
                this.setState({
                    isDashboardRuntimePreloaded: true,
                    ...(initialDashboardEventBatch
                        ? { initialDashboardEventBatch }
                        : {}),
                })
            } else if (this.state.mode !== 'sidebar') {
                await this.setMode('sidebar', {
                    force: forceOpen,
                    state: initialDashboardEventBatch
                        ? { initialDashboardEventBatch }
                        : undefined,
                })
            } else if (initialDashboardEventBatch) {
                this.setState({ initialDashboardEventBatch })
            }

            if (signal.aborted) {
                return
            }
            if (openSidebar && this.state.mode !== 'sidebar') {
                return
            }

            if (hasInitialEditorCommandRequest) {
                return
            }

            if (!this.isSidebarDashboardReady) {
                this.pendingDashboardEvents.push(...dashboardEvents)
                return
            }

            for (const dashboardEvent of dashboardEvents) {
                this.currentInputs.events.emitDetached(dashboardEvent)
            }
        }

        const flushPendingDashboardEvents = () => {
            if (!this.isSidebarDashboardReady) {
                return
            }

            const pendingEvents = this.pendingDashboardEvents.splice(0)

            for (const pendingEvent of pendingEvents) {
                this.currentInputs.events.emitDetached(pendingEvent)
            }
        }

        const getCachedContentEntity = (
            contentEntityId?: string,
        ): ContentEntity | undefined => {
            if (!contentEntityId) {
                return undefined
            }

            return this.deps.globalLogic.state.contentEntities?.[
                contentEntityId
            ] as ContentEntity | undefined
        }

        const getCachedReferencesForContentEntity = (contentEntityId: string) =>
            this.deps.globalLogic.state.referencesByContentEntityId?.[
                contentEntityId
            ]

        const getReferenceIdsForAnnotation = (
            annotation: AnnotationEntity,
        ): string[] => [
            ...new Set([
                ...(annotation.reference_content_ids ?? []),
                ...getContentEntityReferenceIds(
                    getCachedReferencesForContentEntity(annotation.id)
                        ?.contentEntityIds,
                ),
            ]),
        ]

        const getOwnSelectorAnnotations = (
            selectorId: string,
        ): AnnotationEntity[] =>
            this.deps.globalLogic.plugins.highlightAnchoring
                .findAnnotationsBySelectorId(selectorId)
                .filter((annotation) =>
                    isOwnAnnotation(
                        annotation,
                        this.deps.globalLogic.state.user?.id,
                    ),
                )
                .sort(compareNewestFirst)

        const resolveExistingSelectorNote = async (
            selectorId: string,
        ): Promise<AnnotationEntity | undefined> => {
            const cachedAnnotation = getOwnSelectorAnnotations(selectorId)[0]
            if (cachedAnnotation != null) {
                return cachedAnnotation
            }

            const selector = getCachedContentEntity(selectorId)
            if (selector?.type !== 'selector') {
                return undefined
            }

            try {
                await this.deps.globalLogic.loadNotesForContentId(
                    (selector as SelectorEntity).target_id,
                    true,
                )
            } catch (error) {
                // The lookup only finds a note to reopen. A new note still works.
                this.deps.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'sidebar:resolve-existing-selector-note',
                        errorClass: 'yellow',
                    },
                })
                return undefined
            }

            return getOwnSelectorAnnotations(selectorId)[0]
        }

        const resolveSelectorNotesContentId = (
            selectorId: string,
            annotation: AnnotationEntity,
        ): string | undefined => {
            const selector = getCachedContentEntity(selectorId)
            if (selector?.type === 'selector') {
                return (selector as SelectorEntity).target_id
            }

            return getReferenceIdsForAnnotation(annotation).find(
                (referenceId) => referenceId !== selectorId,
            )
        }

        this.eventUnsubscribes.push(
            this.currentInputs.events.listen(async (event) => {
                try {
                    if (
                        event.type === 'dashboardReady' &&
                        event.context === 'sidebar'
                    ) {
                        this.isSidebarDashboardReady = true
                        this.setState({
                            initialDashboardEventBatch: undefined,
                        })
                        flushPendingDashboardEvents()
                        return
                    }

                    if (event.type === 'autoHighlightModeChanged') {
                        this.setState({
                            isAutoHighlightActive: event.isActive,
                        })
                        if (event.isActive && this.state.mode !== 'ribbon') {
                            await this.setMode('ribbon')
                        }
                        if (
                            !event.isActive &&
                            this.state.mode === 'ribbon' &&
                            !this.deps.globalLogic.state.isMobile
                        ) {
                            await this.setMode('default')
                        }
                        return
                    }

                    if (event.type === 'dashboardPageTagRequested') {
                        await this.openTagPicker({
                            targetElement: event.targetElement,
                        })
                        return
                    }

                    if (event.type === 'dashboardSidebarCloseRequested') {
                        await this.setMode(
                            (this.deps.globalLogic.state.isMobile &&
                                this.currentInputs.renderMode ===
                                    'mobile-browser') ||
                                this.currentInputs
                                    .hideMobileActionSidebarOnClose === true
                                ? 'hidden'
                                : 'default',
                        )
                        return
                    }

                    if (
                        event.type ===
                        'dashboardSidebarDisplayModeToggleRequested'
                    ) {
                        await this.setDisplayMode(
                            this.state.displayMode === 'overlay'
                                ? 'sideBySide'
                                : 'overlay',
                        )
                        return
                    }

                    if (event.type === 'shortcutTriggered') {
                        switch (event.shortcutId) {
                            case 'savePage':
                                if (event.shiftKey) {
                                    this.showCurrentWindowTabImportOverlay()
                                    break
                                }

                                {
                                    const previousMode = this.state.mode
                                    const didSave = await this.savePage()
                                    if (didSave && !signal.aborted) {
                                        await this.revealShortcutSaveRibbon(
                                            previousMode,
                                        )
                                    }
                                }
                                break
                            case 'addTag':
                                if (
                                    !this.deps.globalLogic.openSaveNotificationTagPicker()
                                ) {
                                    await this.openTagPicker()
                                }
                                break
                            case 'askAi':
                                await this.askAIShortcut(event.shiftKey)
                                break
                            case 'search':
                                if (event.shiftKey) {
                                    await this.openDashboard()
                                    break
                                }
                                await emitDashboardEvents(
                                    [
                                        {
                                            type: 'dashboardRouteRequested',
                                            route: 'search',
                                            queryMode: 'search',
                                        } as ExtUIEvent,
                                    ],
                                    true,
                                )
                                {
                                    const onboardingSubstepId =
                                        resolveOnboardingSubstepIdForAction({
                                            action: 'open-search',
                                            url: window.location.href,
                                        })
                                    if (onboardingSubstepId) {
                                        this.currentInputs.events.emitDetached({
                                            type: 'onboarding_completeSubsteps',
                                            substepIds: [onboardingSubstepId],
                                        })
                                    }
                                }
                                break
                            case 'showNotes': {
                                await emitDashboardEvents(
                                    [
                                        {
                                            type: 'showNotes',
                                        } as ExtUIEvent,
                                    ],
                                    true,
                                )
                                break
                            }
                            case 'showTranscript': {
                                await this.currentInputs.events.emit({
                                    type: 'sidebarOpen',
                                    route: 'transcript',
                                    mode: 'sidebar',
                                    forceOpen: true,
                                })
                                break
                            }
                        }
                    } else if (event.type === 'selectorReferenceAddRequested') {
                        const routing =
                            event.shiftKey === true
                                ? 'last-active-editor'
                                : event.routing
                        const existingSelectorNote =
                            routing === 'new-note'
                                ? await resolveExistingSelectorNote(
                                      event.selectorId,
                                  )
                                : undefined
                        if (signal.aborted) {
                            return
                        }
                        if (existingSelectorNote != null) {
                            await emitDashboardEvents([
                                {
                                    type: 'showNotes',
                                    contentEntityId:
                                        resolveSelectorNotesContentId(
                                            event.selectorId,
                                            existingSelectorNote,
                                        ),
                                    initialEditNoteId: existingSelectorNote.id,
                                } as ExtUIEvent,
                            ])
                            return
                        }

                        await emitDashboardEvents([
                            {
                                type: 'dashboardMentionRequested',
                                target: 'notes',
                                contentEntityId: event.selectorId,
                                contentEntity: getCachedContentEntity(
                                    event.selectorId,
                                ),
                                routing,
                            } as ExtUIEvent,
                        ])
                        return
                    } else if (event.type === 'editorCommandRequested') {
                        if (
                            this.state.mode !== 'sidebar' ||
                            !this.isSidebarDashboardReady
                        ) {
                            await emitDashboardEvents([event], true)
                        }
                        return
                    } else if (event.type === 'sidebarOpen') {
                        if (
                            event.forceOpen &&
                            event.route !== 'settings' &&
                            event.tab !== 'settings'
                        ) {
                            this.setState({ setForceOpen: true })
                        }

                        const mode = event.mode || 'sidebar'
                        if (mode !== 'sidebar') {
                            if (this.state.mode !== mode) {
                                await this.setMode(mode, {
                                    force: event.forceOpen,
                                })
                            }
                            return
                        }

                        const queryMode =
                            event.queryMode ??
                            (event.route === 'agent-chat'
                                ? 'ask'
                                : event.route === 'search'
                                  ? 'search'
                                  : undefined) ??
                            (event.tab === 'summarize' ||
                            event.tab === 'agent-chat'
                                ? 'ask'
                                : event.tab === 'search'
                                  ? 'search'
                                  : (this.currentInputs.defaultQueryMode ??
                                    'search'))
                        const requestedTab =
                            resolveRequestedTabFromRoute(
                                event.route,
                                queryMode,
                            ) ?? resolveRequestedTab(event.tab, queryMode)
                        const route =
                            event.route ??
                            (requestedTab == null
                                ? this.currentInputs.defaultTab === 'notes'
                                    ? 'notes'
                                    : this.currentInputs.defaultTab ===
                                        'agent-chat'
                                      ? 'agent-chat'
                                      : 'search'
                                : requestedTab === 'reader' ||
                                    requestedTab === 'videoTranscript'
                                  ? 'transcript'
                                  : requestedTab === 'agent-chat' ||
                                      requestedTab === 'notes' ||
                                      requestedTab === 'search' ||
                                      requestedTab === 'settings'
                                    ? requestedTab
                                    : undefined)
                        if (route === 'settings') {
                            preloadSettingsUI(this.deps.bgModules.errorHandling)
                            await emitDashboardEvents(
                                [
                                    {
                                        type: 'dashboardRouteRequested',
                                        route: 'settings',
                                        settingsSearchQuery:
                                            event.settingsSearchQuery,
                                    },
                                ],
                                undefined,
                                false,
                            )
                            return
                        }
                        const settingsState =
                            this.deps.globalLogic.plugins.settings.state
                        const hasConnectedProvider = hasConnectedAIProvider(
                            settingsState.settings?.aiChat.config
                                .aiProviderConnections,
                        )
                        if (
                            route === 'agent-chat' &&
                            event.skipProviderGate !== true &&
                            settingsState.settingsLoadState === 'success' &&
                            settingsState.aiProviderConnectionsLoadState ===
                                'success' &&
                            !hasConnectedProvider
                        ) {
                            this.deps.globalLogic.showFullScreenOverlay(
                                'ai-subscription-setup',
                                undefined,
                                'document-body',
                                false,
                                true,
                                true,
                            )
                            return
                        }
                        const referenceContentId =
                            event.initEditor?.['memex-reference']?.contentId
                        const dashboardEvents: ExtUIEvent[] = []
                        const nextSidebarTab =
                            requestedTab ??
                            (route === 'agent-chat' ||
                            route === 'notes' ||
                            route === 'search'
                                ? route
                                : route === 'transcript'
                                  ? 'reader'
                                  : undefined)

                        if (nextSidebarTab != null) {
                            this.setState({
                                tab: nextSidebarTab,
                                queryMode,
                                visitedTabs: new Set([
                                    ...this.state.visitedTabs,
                                    nextSidebarTab,
                                ]),
                            })
                        }

                        if (route === 'notes') {
                            if (referenceContentId) {
                                dashboardEvents.push({
                                    type: 'dashboardMentionRequested',
                                    target: 'notes',
                                    contentEntityId: referenceContentId,
                                    contentEntity:
                                        getCachedContentEntity(
                                            referenceContentId,
                                        ),
                                    routing: event.selectorReferenceRouting,
                                    editorId: event.initEditor?.editorId,
                                    initialEditNoteId: event.initialEditNoteId,
                                    sourceContext: event.sourceContext,
                                } as ExtUIEvent)
                            } else {
                                dashboardEvents.push({
                                    type: 'showNotes',
                                    contentEntityId: event.notesContentEntityId,
                                    initialEditNoteId: event.initialEditNoteId,
                                    sourceContext: event.sourceContext,
                                } as ExtUIEvent)
                            }
                        } else if (route === 'agent-chat') {
                            if (referenceContentId) {
                                const instantExecutePrompt =
                                    event.instantExecute === true
                                        ? event.instantExecutePrompt?.trim() ||
                                          (await this.resolveDefaultInstantExecutePrompt())
                                        : event.instantExecutePrompt

                                dashboardEvents.push({
                                    type: 'dashboardMentionRequested',
                                    target: 'agent-chat',
                                    contentEntityId: referenceContentId,
                                    contentEntity:
                                        getCachedContentEntity(
                                            referenceContentId,
                                        ),
                                    editorId: event.initEditor?.editorId,
                                    routing: event.selectorReferenceRouting,
                                    threadId: event.threadId,
                                    messageId: event.messageId,
                                    instantExecute: event.instantExecute,
                                    instantExecutePrompt,
                                    skipIfAgentThreadExists:
                                        event.skipIfAgentThreadExists,
                                } as ExtUIEvent)
                            } else {
                                dashboardEvents.push({
                                    type: 'dashboardRouteRequested',
                                    route: 'agent-chat',
                                    queryMode: 'ask',
                                    agentSessionId: event.agentSessionId,
                                    threadId: event.threadId,
                                    messageId: event.messageId,
                                } as ExtUIEvent)
                            }
                        } else if (route === 'search') {
                            dashboardEvents.push({
                                type: 'dashboardRouteRequested',
                                route: 'search',
                                queryMode: 'search',
                                searchQuery: event.searchQuery,
                            } as ExtUIEvent)
                        } else if (route === 'transcript') {
                            dashboardEvents.push({
                                type: 'dashboardRouteRequested',
                                route: 'transcript',
                                transcriptContent: event.readerContent,
                            } as ExtUIEvent)
                        }

                        this.floatNextOpen =
                            event.floating === true &&
                            canSidebarFloat({
                                ...this.deps,
                                ...this.currentInputs,
                            })
                        try {
                            await emitDashboardEvents(
                                dashboardEvents,
                                event.forceOpen,
                            )
                        } finally {
                            this.floatNextOpen = false
                        }
                    } else if (event.type === 'sidebarClose') {
                        if (this.state.mode === 'sidebar') {
                            await this.setMode('default')
                        }
                    } else if (event.type === 'scrollToHighlight') {
                        if (
                            isMobileActionSidebarRuntime({
                                ...this.deps,
                                ...this.currentInputs,
                            }) &&
                            this.state.mode === 'sidebar'
                        ) {
                            await this.setMode('default')
                        }
                    }
                } catch (error) {
                    this.deps.bgModules.errorHandling.events.emitDetached({
                        type: 'captureError',
                        error,
                        options: {
                            context: `sidebar-event-${event.type}`,
                            errorClass: 'red',
                        },
                    })
                    if (!signal.aborted) {
                        this.currentInputs.events.emitDetached({
                            type: 'showError',
                            errorCategory: 'red',
                            message:
                                'The sidebar could not complete the action.',
                        })
                    }
                }
            }),
        )
    }
}
