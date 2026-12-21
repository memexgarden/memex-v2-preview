import { Logic } from '@app/common/features/core/logic/logic'
import { type TaskState } from '@app/common/features/core/logic/logic'
import { LatestRequest } from '@/features/cancellation/latest-request'
import {
    observeSelectionPosition,
    positionSelectionOverlay,
    positionSelectionUndoOverlay,
    type SelectionAnchor,
} from '@/features/core/ui/components/overlay/selection-position'
import type {
    FloatingTooltipStyle,
    HighlightHistoryItem,
    HighlightingTooltipLogicState,
} from './floating-style-types'
export type {
    HighlightHistoryItem,
    HighlightingTooltipLogicState,
} from './floating-style-types'
import type {
    BaseGlobalUILogicType,
    ExtUIContextType,
    ExtUIEvent,
} from '@/ui-scripts/types'
import { isFormElement, isInsideEditor } from '@/utils/editor-detection'
import type {
    AnnotationEntity,
    SelectorEntity,
    TextSelectorEntity,
} from '@app/common/features/page-interactions/types'
import {
    filterContentEntityReferences,
    getContentEntityReferenceIds,
} from '@app/common/features/page-interactions/types'
import { getSelectorEntitiesFromContentEntities } from '@/utils/page-interactions'
import {
    extractMemexReferenceIdsFromJSONContent,
    getAnnotationReferenceContentIds,
} from '@app/common/features/annotations/util/reference-content-ids'
import { type JSONContent } from '@tiptap/core'
import {
    DEFAULT_HIGHLIGHT_COLORS,
    SETTINGS_CONFIG,
} from '@app/common/features/users/types'
import { isOnboardingMemexWikipediaUrl } from '@app/common/features/onboarding/constants'
import { isMemexGetStartedPage } from '@/utils/memex-url-utils'
import { DEFAULT_AGENT_CHAT_EDITOR_ID } from '@/features/shared-composer/types'
import {
    createMobileHotkeyDiagnosticRuntimeId,
    postMobileHotkeyDiagnostic,
} from '@/features/mobile-browser/ui/hotkey-diagnostics'
import { isNativeTouchPresentation } from '@/features/ui-environment/host-environment'
import { resolveCurrentContentEntity } from './contracts'
import {
    createSelectionRangeVirtualElement,
    getHighlightingTooltipPlacement,
    getSelectionRangeContextElement,
} from './positioning'
import {
    registerHighlightingTooltipShortcutConsumer,
    unregisterHighlightingTooltipShortcutConsumer,
    getHighlightingTooltipShortcutConsumer,
} from './shortcut-consumers'

export interface HighlightingTooltipLogicDependencies extends ExtUIContextType<BaseGlobalUILogicType> {
    sendMessageButtonResetTimeout?: number
    sayHelloFakeTimeout?: number
    ownerDocument?: Document
    ownerWindow?: Window
    portalRoot?: HTMLElement
}

type AskAISource = 'highlight-tooltip' | 'context-menu' | 'shortcut'
const PENDING_PDF_IMAGE_SELECTION_CREATION_GRACE_MS = 350
const PENDING_PDF_IMAGE_SELECTION_INTERACTION_PADDING_PX = 24

type PdfTooltipRectResolver = () => DOMRectInit | null

function getClientPointFromEvent(
    event: Event,
): { x: number; y: number } | null {
    if (
        'clientX' in event &&
        typeof event.clientX === 'number' &&
        'clientY' in event &&
        typeof event.clientY === 'number'
    ) {
        return { x: event.clientX, y: event.clientY }
    }

    const changedTouches =
        'changedTouches' in event
            ? (event.changedTouches as TouchList | undefined)
            : undefined
    const touches =
        'touches' in event
            ? (event.touches as TouchList | undefined)
            : undefined
    const touch = changedTouches?.[0] ?? touches?.[0]

    return touch ? { x: touch.clientX, y: touch.clientY } : null
}

function createPdfTooltipSelectionRange(params: {
    rect: DOMRectInit
    getLiveRect?: PdfTooltipRectResolver
    contextElement?: Element | null
}): Range {
    const getRect = () => {
        const liveRect = params.getLiveRect?.()
        return DOMRect.fromRect(liveRect ?? params.rect)
    }

    return {
        getBoundingClientRect: () => getRect(),
        getClientRects: () => [getRect()],
        collapsed: false,
        commonAncestorContainer: params.contextElement ?? undefined,
    } as unknown as Range
}

export class HighlightingTooltipLogic extends Logic<
    Pick<
        HighlightingTooltipLogicDependencies,
        'services' | 'globalLogic' | 'bgModules' | 'storage'
    > & {
        initialInputs: Omit<
            HighlightingTooltipLogicDependencies,
            'services' | 'globalLogic' | 'bgModules' | 'storage' | 'globalState'
        >
    },
    HighlightingTooltipLogicState
> {
    private diagnosticRuntimeId = ''
    private unsubscribe: (() => void) | null = null
    private isInitialized = false
    private requestOwnerSignal = this.signal
    private connectionRequest = new LatestRequest(this.signal)
    private connectionSignal = this.signal
    private tooltipPositionRequest = new LatestRequest(this.signal)
    private undoPositionRequest = new LatestRequest(this.signal)
    private highlightClickRequest = new LatestRequest(this.signal)
    private highlightHistory: HighlightHistoryItem[] = []
    private undoDebounceTimer: ReturnType<typeof setTimeout> | null = null
    private countdownInterval: ReturnType<typeof setInterval> | null = null
    private removeOwnerDocumentListeners: (() => void) | null = null
    private highlightsToDelete: HighlightHistoryItem[] = []
    private tooltipContainerRef: HTMLElement | null = null
    private undoTooltipContainerRef: HTMLElement | null = null
    private removeTooltipAutoUpdate: (() => void) | null = null
    private removeUndoTooltipAutoUpdate: (() => void) | null = null
    private removePdfTooltipListeners: (() => void) | null = null
    private pdfTooltipAnimationFrame: number | null = null
    private wasJustClosedByEscape: boolean = false
    private pendingPdfImageSelectionStartedAt = 0
    private isPendingPdfImageSelectionPointerActive = false
    private pressedModifierKeys = new Set<string>()
    private pendingNoSelectionHighlightShortcut: {
        modifierKey: string
    } | null = null
    private pendingNoSelectionAnnotationShortcut: {
        modifierKey: string
    } | null = null

    private getOwnerDocument(): Document {
        return this.currentInputs.ownerDocument ?? document
    }

    private getOwnerWindow(): Window['window'] {
        return (
            this.currentInputs.ownerWindow?.window ??
            this.getOwnerDocument().defaultView ??
            window
        )
    }

    hasShortcutSelection = (): boolean =>
        this.state.pendingPdfImageSelectionId != null ||
        this.getLiveTextSelectionRange() != null

    isShortcutDocumentFocused = (): boolean =>
        this.getOwnerDocument().hasFocus()

    isTopLevelShortcutDocument = (): boolean =>
        this.getOwnerDocument() === document

    private maybeCompleteOnboardingWebHighlight(): void {
        const currentContentEntity = resolveCurrentContentEntity(
            this.deps.globalLogic.state,
        )
        const onboardingUrl =
            this.deps.globalLogic.plugins.onboarding.state.currentUrl ??
            currentContentEntity?.url ??
            (typeof window !== 'undefined' ? window.location.href : '')

        if (!isOnboardingMemexWikipediaUrl(onboardingUrl)) {
            return
        }

        this.currentInputs.events.emitDetached({
            type: 'onboarding_completeSubsteps',
            substepIds: ['annotation-web-highlight'],
        })
    }

    private maybeCompleteOnboardingWebAskAIFromTooltip(
        source: AskAISource | undefined,
    ): void {
        if (source !== 'highlight-tooltip') {
            return
        }

        const currentContentEntity = resolveCurrentContentEntity(
            this.deps.globalLogic.state,
        )
        const onboardingUrl =
            this.deps.globalLogic.plugins.onboarding.state.currentUrl ??
            currentContentEntity?.url ??
            (typeof window !== 'undefined' ? window.location.href : '')

        if (!isOnboardingMemexWikipediaUrl(onboardingUrl)) {
            return
        }

        this.currentInputs.events.emitDetached({
            type: 'onboarding_completeSubsteps',
            substepIds: ['ask-ai-about-sections-web'],
        })
    }

    private isAiEditorId(editorId?: string | null): editorId is string {
        return editorId?.startsWith('agent-chat-') ?? false
    }

    private getClickedSelector(): SelectorEntity | null {
        const selectorId = this.state.clickedSelectorId
        if (!selectorId) {
            return null
        }
        const entity = this.deps.globalLogic.state.contentEntities[selectorId]

        return entity?.type === 'selector' ? (entity as SelectorEntity) : null
    }

    private clearClickedHighlightSelection(): void {
        if (!this.state.clickedSelectorId) {
            return
        }
        this.deps.globalLogic.plugins.highlightAnchoring.clearHighlightSelection(
            this.state.clickedSelectorId,
        )
    }

    private clearPendingPdfImageSelection(): void {
        const selectionId = this.state.pendingPdfImageSelectionId
        if (!selectionId) {
            return
        }
        this.currentInputs.events.emitDetached({
            type: 'pdfImageSelectionDismissed',
            selectionId,
        })
    }

    private getPreferredAiEditorId(): string {
        const activeEditorId = this.deps.globalLogic.state.activeEditorId

        if (
            this.isAiEditorId(activeEditorId) &&
            this.deps.globalLogic.getEditor(activeEditorId)
        ) {
            return activeEditorId
        }

        return DEFAULT_AGENT_CHAT_EDITOR_ID
    }

    private requestSelectorReferenceAdd(params: {
        selectorId: string
        routing: 'new-note' | 'last-active-editor'
    }): void {
        this.currentInputs.events.emitDetached({
            type: 'selectorReferenceAddRequested',
            selectorId: params.selectorId,
            routing: params.routing,
        })
    }

    constructor(
        deps: Pick<
            HighlightingTooltipLogicDependencies,
            'services' | 'globalLogic' | 'bgModules' | 'storage'
        > & {
            initialInputs: Omit<
                HighlightingTooltipLogicDependencies,
                | 'services'
                | 'globalLogic'
                | 'bgModules'
                | 'storage'
                | 'globalState'
            >
        },
    ) {
        super({
            deps,
            initialState: {
                reply: '',
                message: '',
                messageSendState: 'pristine',
                enableTooltipState: 'pristine',
                enableTooltipError: null,
                blockTooltipState: 'pristine',
                blockTooltipError: null,
                deleteHighlightState: 'pristine',
                deleteHighlightError: null,
                deletePendingHighlightsState: 'pristine',
                deletePendingHighlightsError: null,
                flushPendingHighlightsState: 'pristine',
                flushPendingHighlightsError: null,
                isOpen: false,
                selectionRange: null,
                isDisabledForSession: false,
                isColorPickerOpen: false,
                isUndoTooltipVisible: false,
                pendingDeletes: [],
                undoCountdown: 0,
                clickedSelectorId: null,
                canDeleteClickedSelector: false,
                pendingPdfImageSelectionId: null,
                pendingPdfImageSelectionColor: null,
                isAutoHighlightActive: false,
                isMoreMenuOpen: false,
                moreButtonElement: null,
                showOnlyMyNotes: false,
                tooltipFloatingStyles: {},
                pdfTooltipStyles: null,
                undoTooltipFloatingStyles: {},
                tooltipPageUrl: '',
            },
        })
    }

    protected async onInitialize() {
        if (!this.diagnosticRuntimeId) {
            this.diagnosticRuntimeId = createMobileHotkeyDiagnosticRuntimeId(
                'highlighting-tooltip',
            )
            this.setState({
                tooltipPageUrl:
                    typeof window !== 'undefined' ? window.location.href : '',
            })
        }

        const signal = this.signal
        if (signal !== this.requestOwnerSignal) {
            this.requestOwnerSignal = signal
            this.connectionRequest = new LatestRequest(signal)
            this.tooltipPositionRequest = new LatestRequest(signal)
            this.undoPositionRequest = new LatestRequest(signal)
            this.highlightClickRequest = new LatestRequest(signal)
        }

        this.connect()
    }

    connect = (): void => {
        postMobileHotkeyDiagnostic({
            stage: 'tooltip-initialize-called',
            runtimeId: this.diagnosticRuntimeId,
            details: { wasInitialized: this.isInitialized },
        })
        if (this.signal.aborted || this.isInitialized) {
            return
        }
        this.isInitialized = true
        this.connectionSignal = this.connectionRequest.start()

        registerHighlightingTooltipShortcutConsumer(
            this.currentInputs.events,
            this,
        )
        this.unsubscribe = this.listen(
            this.currentInputs.events,
            this.handleContentScriptEvent,
        )
        postMobileHotkeyDiagnostic({
            stage: 'tooltip-initialized',
            runtimeId: this.diagnosticRuntimeId,
        })

        this.bindOwnerDocumentListeners()
        this.restartPositioning()
    }

    protected async onCleanup() {
        this.disconnect()
    }

    disconnect = (): void => {
        postMobileHotkeyDiagnostic({
            stage: 'tooltip-cleanup-called',
            runtimeId: this.diagnosticRuntimeId,
            details: { wasInitialized: this.isInitialized },
        })
        if (!this.isInitialized) {
            return
        }
        this.isInitialized = false
        this.connectionRequest.cancel()
        this.tooltipPositionRequest.cancel()
        this.undoPositionRequest.cancel()
        this.highlightClickRequest.cancel()

        this.unsubscribe?.()
        this.unsubscribe = null
        unregisterHighlightingTooltipShortcutConsumer(
            this.currentInputs.events,
            this,
        )

        if (this.state.pendingDeletes.length > 0) {
            this.executePendingDeletesDirectly()
        }

        postMobileHotkeyDiagnostic({
            stage: 'tooltip-cleaned-up',
            runtimeId: this.diagnosticRuntimeId,
        })
        this.removeOwnerDocumentListeners?.()
        this.removeOwnerDocumentListeners = null
        this.clearUndoTimers()
        this.stopTooltipPositioning()
        this.stopUndoTooltipPositioning()
    }

    setTooltipContainerRef = (element: HTMLElement | null) => {
        if (this.tooltipContainerRef === element) {
            return
        }
        this.tooltipContainerRef = element
        this.restartTooltipPositioning()
    }

    setUndoTooltipContainerRef = (element: HTMLElement | null) => {
        if (this.undoTooltipContainerRef === element) {
            return
        }
        this.undoTooltipContainerRef = element
        this.restartUndoTooltipPositioning()
    }

    setMoreButtonRef = (element: HTMLButtonElement | null) => {
        if (this.state.moreButtonElement !== element) {
            this.setState({ moreButtonElement: element })
        }
    }

    protected onInputsChange(previous: { ownerDocument?: Document }): void {
        if (
            this.isInitialized &&
            (previous.ownerDocument ?? document) !== this.getOwnerDocument()
        ) {
            this.bindOwnerDocumentListeners()
            this.resetTooltipState()
        }
        this.restartPositioning()
    }

    private bindOwnerDocumentListeners(): void {
        this.removeOwnerDocumentListeners?.()
        const ownerDocument = this.getOwnerDocument()
        const selectionEvents = [
            'mouseup',
            'keyup',
            'selectionchange',
            'touchstart',
            'touchend',
        ]
        const handleKeyDown = (event: KeyboardEvent) =>
            this.handleKeyboardShortcut(event)
        const handleKeyUp = (event: KeyboardEvent) =>
            this.handleModifierKeyUp(event)
        const handlePointerDown = (event: PointerEvent) =>
            this.handlePendingPdfImagePointerDown(event)

        for (const event of selectionEvents) {
            ownerDocument.addEventListener(event, this.handleSelection)
        }
        ownerDocument.addEventListener('keydown', handleKeyDown, true)
        ownerDocument.addEventListener('keyup', handleKeyUp, true)
        ownerDocument.addEventListener('pointerdown', handlePointerDown, true)
        this.removeOwnerDocumentListeners = () => {
            for (const event of selectionEvents) {
                ownerDocument.removeEventListener(event, this.handleSelection)
            }
            ownerDocument.removeEventListener('keydown', handleKeyDown, true)
            ownerDocument.removeEventListener('keyup', handleKeyUp, true)
            ownerDocument.removeEventListener(
                'pointerdown',
                handlePointerDown,
                true,
            )
        }
    }

    private restartPositioning(): void {
        if (!this.isInitialized) {
            return
        }
        this.restartTooltipPositioning()
        this.restartUndoTooltipPositioning()
    }

    private stopTooltipPositioning(): void {
        this.tooltipPositionRequest.cancel()
        this.removeTooltipAutoUpdate?.()
        this.removeTooltipAutoUpdate = null
        this.removePdfTooltipListeners?.()
        this.removePdfTooltipListeners = null
        if (this.pdfTooltipAnimationFrame != null) {
            this.getOwnerWindow().cancelAnimationFrame(
                this.pdfTooltipAnimationFrame,
            )
            this.pdfTooltipAnimationFrame = null
        }
    }

    private stopUndoTooltipPositioning(): void {
        this.undoPositionRequest.cancel()
        this.removeUndoTooltipAutoUpdate?.()
        this.removeUndoTooltipAutoUpdate = null
    }

    private restartTooltipPositioning(): void {
        this.stopTooltipPositioning()

        const selectionRange = this.state.selectionRange
        const floatingElement = this.tooltipContainerRef
        if (!selectionRange || !floatingElement) {
            this.setTooltipFloatingStyles({})
            this.setPdfTooltipStyles(null)
            return
        }

        const contextElement = getSelectionRangeContextElement(selectionRange)
        const currentContentEntity = resolveCurrentContentEntity(
            this.deps.globalLogic.state,
        )
        const isPdfTooltip =
            currentContentEntity?.type === 'pdf' &&
            this.currentInputs.portalRoot != null &&
            contextElement != null

        if (isPdfTooltip) {
            this.setTooltipFloatingStyles({})
            this.updatePdfTooltipPosition(
                createSelectionRangeVirtualElement(selectionRange),
            )
            this.bindPdfTooltipListeners(contextElement)
            return
        }

        this.setPdfTooltipStyles(null)
        const reference = createSelectionRangeVirtualElement(
            selectionRange,
            isNativeTouchPresentation(this.getOwnerWindow()),
        )
        const update = () => {
            void this.updateTooltipFloatingPosition(reference, floatingElement)
        }
        this.removeTooltipAutoUpdate = observeSelectionPosition(
            reference,
            floatingElement,
            update,
            {
                ancestorScroll: true,
                elementResize: true,
                layoutShift: true,
            },
        )
        update()
    }

    private setTooltipState(
        updates: Partial<HighlightingTooltipLogicState>,
    ): void {
        const nextUpdates =
            updates.clickedSelectorId === null &&
            updates.canDeleteClickedSelector === undefined
                ? { ...updates, canDeleteClickedSelector: false }
                : updates
        this.setState({ ...nextUpdates, tooltipPageUrl: window.location.href })
        this.restartTooltipPositioning()
    }

    private async updateTooltipFloatingPosition(
        reference: SelectionAnchor,
        floatingElement: HTMLElement,
    ): Promise<void> {
        const signal = this.tooltipPositionRequest.start()
        const clickedSelector = this.getClickedSelector()
        const result = await positionSelectionOverlay(
            reference,
            floatingElement,
            getHighlightingTooltipPlacement({
                isDrawingSelector: clickedSelector?.selector_type === 'drawing',
                isImageSelector: clickedSelector?.selector_type === 'image',
                isPendingPdfImageSelection:
                    this.state.pendingPdfImageSelectionId != null,
            }),
        )

        if (signal.aborted || floatingElement !== this.tooltipContainerRef) {
            return
        }

        this.setTooltipFloatingStyles({
            position: result.strategy,
            left: 0,
            top: 0,
            transform: `translate(${result.x}px, ${result.y}px)`,
        })
    }

    private bindPdfTooltipListeners(contextElement: Element): void {
        const ownerWindow = this.getOwnerWindow()
        const scheduleUpdate = () => {
            if (this.pdfTooltipAnimationFrame != null) {
                return
            }
            this.pdfTooltipAnimationFrame = ownerWindow.requestAnimationFrame(
                () => {
                    this.pdfTooltipAnimationFrame = null
                    const selectionRange = this.state.selectionRange
                    if (!selectionRange) {
                        return
                    }
                    this.updatePdfTooltipPosition(
                        createSelectionRangeVirtualElement(selectionRange),
                    )
                },
            )
        }

        contextElement.addEventListener('scroll', scheduleUpdate, {
            passive: true,
        })
        ownerWindow.addEventListener('resize', scheduleUpdate)
        this.removePdfTooltipListeners = () => {
            contextElement.removeEventListener('scroll', scheduleUpdate)
            ownerWindow.removeEventListener('resize', scheduleUpdate)
        }
    }

    private updatePdfTooltipPosition(reference: SelectionAnchor): void {
        const portalRoot = this.currentInputs.portalRoot
        if (!portalRoot) {
            this.setPdfTooltipStyles(null)
            return
        }

        const selectionRect = reference.getBoundingClientRect()
        const portalRect = portalRoot.getBoundingClientRect()
        this.setPdfTooltipStyles({
            position: 'absolute',
            left: `${selectionRect.left - portalRect.left}px`,
            top: `${selectionRect.bottom - portalRect.top + 10}px`,
        })
    }

    private restartUndoTooltipPositioning(): void {
        this.stopUndoTooltipPositioning()

        const floatingElement = this.undoTooltipContainerRef
        if (!floatingElement) {
            this.setUndoTooltipFloatingStyles({})
            return
        }

        const ownerWindow = this.getOwnerWindow()
        const reference: SelectionAnchor = {
            contextElement: this.getOwnerDocument().body,
            getBoundingClientRect: () =>
                ({
                    x: 20,
                    y: ownerWindow.innerHeight - 70,
                    top: ownerWindow.innerHeight - 70,
                    left: 20,
                    bottom: ownerWindow.innerHeight - 20,
                    right: 220,
                    width: 200,
                    height: 50,
                }) as DOMRect,
        }
        const update = () => {
            void this.updateUndoTooltipFloatingPosition(
                reference,
                floatingElement,
            )
        }

        this.removeUndoTooltipAutoUpdate = observeSelectionPosition(
            reference,
            floatingElement,
            update,
        )
        update()
    }

    private async updateUndoTooltipFloatingPosition(
        reference: SelectionAnchor,
        floatingElement: HTMLElement,
    ): Promise<void> {
        const signal = this.undoPositionRequest.start()
        const result = await positionSelectionUndoOverlay(
            reference,
            floatingElement,
        )

        if (
            signal.aborted ||
            floatingElement !== this.undoTooltipContainerRef
        ) {
            return
        }

        this.setUndoTooltipFloatingStyles({
            position: result.strategy,
            left: 0,
            top: 0,
            transform: `translate(${result.x}px, ${result.y}px)`,
        })
    }

    private setTooltipFloatingStyles(styles: FloatingTooltipStyle): void {
        if (
            this.haveSameFloatingStyles(
                this.state.tooltipFloatingStyles,
                styles,
            )
        ) {
            return
        }
        this.setState({ tooltipFloatingStyles: styles })
    }

    private setPdfTooltipStyles(styles: FloatingTooltipStyle | null): void {
        if (this.haveSameFloatingStyles(this.state.pdfTooltipStyles, styles)) {
            return
        }
        this.setState({ pdfTooltipStyles: styles })
    }

    private setUndoTooltipFloatingStyles(styles: FloatingTooltipStyle): void {
        if (
            this.haveSameFloatingStyles(
                this.state.undoTooltipFloatingStyles,
                styles,
            )
        ) {
            return
        }
        this.setState({ undoTooltipFloatingStyles: styles })
    }

    private haveSameFloatingStyles(
        current: FloatingTooltipStyle | null,
        next: FloatingTooltipStyle | null,
    ): boolean {
        return (
            current?.position === next?.position &&
            current?.left === next?.left &&
            current?.top === next?.top &&
            current?.bottom === next?.bottom &&
            current?.transform === next?.transform &&
            current?.maxWidth === next?.maxWidth
        )
    }

    private isPageReadyForStorageOps(): boolean {
        return this.deps.globalLogic.state.pageReadyForStorageOps === true
    }

    private getHighlightTooltipSetting() {
        const settings = this.deps.globalLogic.plugins.settings.state.settings
        return (
            settings?.inpageUi.find((item) => item.id === 'highlightTooltip') ??
            SETTINGS_CONFIG.inpageUi.find(
                (item) => item.id === 'highlightTooltip',
            )
        )
    }

    private isHighlightTooltipEnabled(): boolean {
        return this.getHighlightTooltipSetting()?.config?.enabled ?? false
    }

    private getLiveTextSelectionRange(): Range | null {
        const selection = this.getOwnerWindow().getSelection()
        if (
            !selection ||
            selection.rangeCount === 0 ||
            selection.isCollapsed ||
            selection.toString().trim().length === 0
        ) {
            return null
        }

        const range = selection.getRangeAt(0)
        return range.collapsed ? null : range
    }

    private async toggleHighlightTooltipSetting(): Promise<void> {
        const signal = this.signal
        const nextEnabled = !this.isHighlightTooltipEnabled()

        await this.deps.globalLogic.plugins.settings.updateSettingConfig(
            'highlightTooltip',
            { enabled: nextEnabled },
        )
        if (signal.aborted) {
            return
        }
        if (!nextEnabled) {
            this.resetTooltipState()
        }

        this.currentInputs.events.emitDetached({
            type: 'showSaveNotification',
            notificationType: 'highlightTooltip',
            status: nextEnabled ? 'enabled' : 'disabled',
        })
    }

    private getShortcutConfig(shortcutId: string) {
        const settings = this.deps.globalLogic.plugins.settings.state.settings
        const shortcutActions =
            settings?.shortcuts.actions ?? SETTINGS_CONFIG.shortcuts.actions

        return shortcutActions.find((action) => action.id === shortcutId)
            ?.config
    }

    private getShortcutPrimaryModifier(shortcutId: string): string | null {
        const shortcut = this.getShortcutConfig(shortcutId)?.shortcut
        const modifier = shortcut?.find((part) =>
            [
                'alt',
                'ctrl',
                'control',
                'meta',
                'cmd',
                'command',
                'shift',
            ].includes(part.toLowerCase()),
        )

        return modifier ? this.normalizeModifierKey(modifier) : null
    }

    private normalizeModifierKey(key: string): string {
        const lowerKey = key.toLowerCase()
        if (lowerKey === 'control') {
            return 'ctrl'
        }
        if (lowerKey === 'cmd' || lowerKey === 'command') {
            return 'meta'
        }
        return lowerKey
    }

    private trackModifierKeys(event: KeyboardEvent): void {
        if (event.altKey) {
            this.pressedModifierKeys.add('alt')
        }
        if (event.ctrlKey) {
            this.pressedModifierKeys.add('ctrl')
        }
        if (event.metaKey) {
            this.pressedModifierKeys.add('meta')
        }
        if (event.shiftKey) {
            this.pressedModifierKeys.add('shift')
        }
    }

    private handleModifierKeyUp = (event: KeyboardEvent): void => {
        const modifierKey = this.normalizeModifierKey(event.key)
        if (
            modifierKey !== 'alt' &&
            modifierKey !== 'ctrl' &&
            modifierKey !== 'meta' &&
            modifierKey !== 'shift'
        ) {
            return
        }

        this.pressedModifierKeys.delete(modifierKey)
        if (
            this.pendingNoSelectionAnnotationShortcut?.modifierKey ===
            modifierKey
        ) {
            this.pendingNoSelectionAnnotationShortcut = null
        }
        if (
            this.pendingNoSelectionHighlightShortcut?.modifierKey !==
            modifierKey
        ) {
            return
        }

        this.pendingNoSelectionHighlightShortcut = null
        void this.toggleHighlightTooltipSetting()
    }

    toggleAutoHighlightMode = () => {
        const nextIsAutoHighlightActive = !this.state.isAutoHighlightActive
        this.pendingNoSelectionHighlightShortcut = null
        this.setState({
            isAutoHighlightActive: nextIsAutoHighlightActive,
            isOpen: nextIsAutoHighlightActive,
            selectionRange: this.state.selectionRange,
            clickedSelectorId: null,
            pendingPdfImageSelectionId: null,
            pendingPdfImageSelectionColor: null,
            isColorPickerOpen: false,
            isMoreMenuOpen: false,
        })
        this.currentInputs.events.emitDetached({
            type: 'autoHighlightModeChanged',
            isActive: nextIsAutoHighlightActive,
        })
    }

    toggleShowOnlyMyNotes = () => {
        const nextShowOnlyMyNotes = !this.state.showOnlyMyNotes
        this.pendingNoSelectionAnnotationShortcut = null
        this.setState({
            showOnlyMyNotes: nextShowOnlyMyNotes,
            isMoreMenuOpen: false,
        })
        this.currentInputs.events.emitDetached({
            type: 'annotationVisibilityModeChanged',
            showOnlyMyNotes: nextShowOnlyMyNotes,
        })
    }

    requestPdfTooltipReposition = () => {
        const selectionRange = this.state.selectionRange
        if (selectionRange) {
            this.updatePdfTooltipPosition(
                createSelectionRangeVirtualElement(selectionRange),
            )
        }
    }

    openMoreMenu = () => {
        this.setState({ isMoreMenuOpen: true })
    }

    closeMoreMenu = () => {
        this.setState({ isMoreMenuOpen: false })
    }

    toggleMoreMenu = () => {
        if (this.state.isMoreMenuOpen) {
            this.closeMoreMenu()
        } else {
            this.openMoreMenu()
        }
    }

    runMoreMenuAction = (action: () => void) => {
        this.closeMoreMenu()
        action()
    }

    enableHighlightTooltip = async (): Promise<void> => {
        const enableTooltip = (async () => {
            const signal = this.signal
            await this.deps.globalLogic.plugins.settings.updateSettingConfig(
                'highlightTooltip',
                { enabled: true },
            )
            if (signal.aborted) {
                return
            }
            this.currentInputs.events.emitDetached({
                type: 'showSaveNotification',
                notificationType: 'highlightTooltip',
                status: 'enabled',
            })

            this.setState({
                isDisabledForSession: false,
                isMoreMenuOpen: false,
            })
        })()
        await this.executeTask('enableTooltip', async () => {
            await enableTooltip
        })
        await enableTooltip
    }

    blockHighlightTooltipOnCurrentPage = async (): Promise<void> => {
        const blockTooltip = (async () => {
            const signal = this.connectionSignal
            const setting = this.getHighlightTooltipSetting()
            const currentContentEntity = resolveCurrentContentEntity(
                this.deps.globalLogic.state,
            )
            const currentUrl =
                currentContentEntity?.url ??
                this.getOwnerWindow().location.href.split('#')[0]
            const blocklist = setting?.config?.blocklist ?? []

            await this.deps.globalLogic.plugins.settings.updateSettingConfig(
                'highlightTooltip',
                {
                    blocklist: blocklist.includes(currentUrl)
                        ? blocklist
                        : [...blocklist, currentUrl],
                },
            )

            if (!signal.aborted) {
                this.resetTooltipState()
            }
        })()
        await this.executeTask('blockTooltip', async () => {
            await blockTooltip
        })
        await blockTooltip
    }

    private handleNoSelectionHighlightShortcut = async (): Promise<void> => {
        const modifierKey = this.getShortcutPrimaryModifier('createHighlight')
        if (!modifierKey || !this.pressedModifierKeys.has(modifierKey)) {
            await this.toggleHighlightTooltipSetting()
            return
        }

        if (
            this.pendingNoSelectionHighlightShortcut?.modifierKey ===
            modifierKey
        ) {
            this.toggleAutoHighlightMode()
            return
        }

        this.pendingNoSelectionHighlightShortcut = { modifierKey }
    }

    private handleNoSelectionAnnotationShortcut = (): void => {
        const modifierKey = this.getShortcutPrimaryModifier('createAnnotation')
        if (!modifierKey || !this.pressedModifierKeys.has(modifierKey)) {
            return
        }

        if (
            this.pendingNoSelectionAnnotationShortcut?.modifierKey ===
            modifierKey
        ) {
            this.toggleShowOnlyMyNotes()
            return
        }

        this.pendingNoSelectionAnnotationShortcut = { modifierKey }
    }

    private isTooltipBlockedForCurrentPage(): boolean {
        if (
            !this.state.isAutoHighlightActive &&
            this.state.isDisabledForSession
        ) {
            return true
        }

        if (!this.isPageReadyForStorageOps()) {
            return true
        }

        const highlightTooltipSetting = this.getHighlightTooltipSetting()

        if (
            !this.state.isAutoHighlightActive &&
            !highlightTooltipSetting?.config?.enabled
        ) {
            return true
        }

        const blocklist = highlightTooltipSetting?.config?.blocklist ?? []
        const currentContentEntity = resolveCurrentContentEntity(
            this.deps.globalLogic.state,
        )
        const currentUrl = currentContentEntity?.url ?? window.location.href

        if (isMemexGetStartedPage(currentUrl)) {
            return true
        }

        return blocklist.some((blocklistItem) =>
            currentUrl.includes(blocklistItem),
        )
    }

    private isSelectionEventInsideEditor(
        event?: MouseEvent | KeyboardEvent | TouchEvent | Event,
    ): boolean {
        if (!event) {
            return isInsideEditor(event, this.getOwnerDocument())
        }

        if (event.type === 'keyup' || event.type === 'keydown') {
            return isInsideEditor(event, this.getOwnerDocument())
        }

        const ownerWindow = this.getOwnerWindow()
        const path = event.composedPath?.() ?? []
        for (const node of path) {
            if (!(node instanceof ownerWindow.HTMLElement)) {
                continue
            }

            if (node.closest('.memex-editor-wrapper')) {
                return true
            }

            if (
                node.isContentEditable ||
                isFormElement(node) ||
                node.closest('[contenteditable="true"]') ||
                node.closest('[contenteditable=""]')
            ) {
                return true
            }
        }

        const target = event.target
        if (target instanceof ownerWindow.HTMLElement) {
            if (
                target.closest('.memex-editor-wrapper') ||
                target.isContentEditable ||
                isFormElement(target)
            ) {
                return true
            }
        }

        return false
    }

    private isEventInsideTooltip(event: Event): boolean {
        const ownerWindow = this.getOwnerWindow()
        const path = event.composedPath?.() ?? []
        const target = event.target

        const isInsideColorPicker = path.some(
            (node) =>
                node instanceof ownerWindow.Element &&
                node.getAttribute('data-overlay-id') ===
                    'highlight-color-picker',
        )
        if (isInsideColorPicker) {
            return true
        }

        if (!this.tooltipContainerRef) {
            return false
        }

        return (
            (target instanceof ownerWindow.Node &&
                this.tooltipContainerRef.contains(target)) ||
            path.some(
                (node) =>
                    node instanceof ownerWindow.Node &&
                    this.tooltipContainerRef?.contains(node),
            )
        )
    }

    private isEventInsidePdfImageSelectionSurface(event: Event): boolean {
        const path = event.composedPath?.() ?? []

        return (
            path.some(
                (node) =>
                    node instanceof Element &&
                    (node.classList.contains('pdfManualImageLayer') ||
                        node.classList.contains('pdfManualImageSelectionBox')),
            ) || this.isEventInsidePendingPdfImageSelectionRect(event)
        )
    }

    private isEventInsidePdfTooltipContext(event: Event): boolean {
        const context = this.state.selectionRange?.commonAncestorContainer
        if (!(context instanceof Element)) {
            return false
        }

        const path = event.composedPath?.() ?? []
        const target = event.target
        return (
            (target instanceof Node && context.contains(target)) ||
            path.some(
                (node) =>
                    node instanceof Node &&
                    (node === context || context.contains(node)),
            )
        )
    }

    private isEventInsidePendingPdfImageSelectionRect(event: Event): boolean {
        const rect = this.state.selectionRange?.getBoundingClientRect()
        const point = getClientPointFromEvent(event)
        if (!rect || !point) {
            return false
        }

        const padding = PENDING_PDF_IMAGE_SELECTION_INTERACTION_PADDING_PX
        return (
            point.x >= rect.left - padding &&
            point.x <= rect.right + padding &&
            point.y >= rect.top - padding &&
            point.y <= rect.bottom + padding
        )
    }

    private handlePendingPdfImagePointerDown = (event: PointerEvent) => {
        if (!this.state.pendingPdfImageSelectionId) {
            return
        }
        if (this.isEventInsideTooltip(event)) {
            return
        }
        if (this.isPendingPdfImageSelectionCreationGesture()) {
            return
        }
        if (this.isEventInsidePdfTooltipContext(event)) {
            return
        }
        if (this.isEventInsidePdfImageSelectionSurface(event)) {
            this.isPendingPdfImageSelectionPointerActive = true
            return
        }

        this.dismissTooltip()
    }

    private isPendingPdfImageSelectionCreationGesture(): boolean {
        return (
            Date.now() - this.pendingPdfImageSelectionStartedAt <
            PENDING_PDF_IMAGE_SELECTION_CREATION_GRACE_MS
        )
    }

    private isPendingPdfImageSelectionInteractionEnd(event: Event): boolean {
        if (!this.isPendingPdfImageSelectionPointerActive) {
            return false
        }

        if (event.type === 'mouseup' || event.type === 'touchend') {
            this.isPendingPdfImageSelectionPointerActive = false
            return true
        }

        return false
    }

    handleSelection = (
        event?: MouseEvent | KeyboardEvent | TouchEvent | Event,
    ) => {
        if (this.isTooltipBlockedForCurrentPage()) {
            if (
                this.state.isOpen ||
                this.state.selectionRange ||
                this.state.clickedSelectorId
            ) {
                this.setState({
                    isOpen: false,
                    selectionRange: null,
                    clickedSelectorId: null,
                })
            }
            return
        }

        if (this.isSelectionEventInsideEditor(event)) {
            this.setState({
                isOpen: false,
                selectionRange: null,
                clickedSelectorId: null,
            })
            return
        }

        if (event && this.isEventInsideTooltip(event)) {
            return
        }

        if (
            event &&
            (event.type === 'mouseup' ||
                event.type === 'touchstart' ||
                event.type === 'touchend')
        ) {
            if (this.state.pendingPdfImageSelectionId) {
                if (
                    event.type === 'touchstart' &&
                    this.isEventInsidePdfImageSelectionSurface(event)
                ) {
                    this.isPendingPdfImageSelectionPointerActive = true
                    return
                }
                if (this.isPendingPdfImageSelectionInteractionEnd(event)) {
                    return
                }
                if (this.isPendingPdfImageSelectionCreationGesture()) {
                    return
                }
                if (this.isEventInsidePdfTooltipContext(event)) {
                    return
                }
                if (this.isEventInsidePdfImageSelectionSurface(event)) {
                    return
                }
                this.dismissTooltip()
                return
            }
        }

        // Don't reopen tooltip on keyup if it was just closed by Escape
        if (event?.type === 'keyup' && this.wasJustClosedByEscape) {
            this.wasJustClosedByEscape = false
            return
        }

        const selection = this.getOwnerDocument().getSelection()

        if (
            event?.type === 'selectionchange' &&
            this.shouldDismissForEmptyTextSelection() &&
            this.getLiveTextSelectionRange() == null
        ) {
            this.dismissTooltip()
            return
        }

        // On mobile, selectionchange fires frequently. We only want to update if there's an actual selection.
        // If it's collapsed (e.g., during a tap), we let mouseup/touchstart handle closing the tooltip
        // to avoid race conditions when clicking buttons inside the tooltip.
        if (
            event?.type === 'selectionchange' &&
            (!selection || selection.isCollapsed)
        ) {
            return
        }

        this.updateSelection(selection, {
            commitAutoHighlight:
                event?.type === 'mouseup' ||
                event?.type === 'touchend' ||
                event?.type === 'keyup',
        })
    }

    private shouldDismissForEmptyTextSelection(): boolean {
        return (
            this.state.isOpen &&
            this.state.selectionRange != null &&
            !this.state.isAutoHighlightActive &&
            !this.state.clickedSelectorId &&
            !this.state.pendingPdfImageSelectionId &&
            !this.isTooltipBlockedForCurrentPage()
        )
    }

    private clearUndoTimers = () => {
        if (this.undoDebounceTimer) {
            clearTimeout(this.undoDebounceTimer)
            this.undoDebounceTimer = null
        }
        if (this.countdownInterval) {
            clearInterval(this.countdownInterval)
            this.countdownInterval = null
        }
    }

    private startCountdown = () => {
        this.clearUndoTimers()

        this.setState({
            undoCountdown: 10,
        })

        this.countdownInterval = setInterval(() => {
            const newCountdown = this.state.undoCountdown - 1
            if (newCountdown <= 0) {
                this.executePendingDeletes()
            } else {
                this.setState({
                    undoCountdown: newCountdown,
                })
            }
        }, 1000)

        this.undoDebounceTimer = setTimeout(() => {
            this.executePendingDeletes()
        }, 10000)
    }

    private executePendingDeletes = async () => {
        const { pendingDeletes } = this.state
        this.clearUndoTimers()
        if (pendingDeletes.length === 0) {
            return
        }

        this.highlightsToDelete.push(...pendingDeletes)
        this.setState({
            isUndoTooltipVisible: false,
            pendingDeletes: [],
            undoCountdown: 0,
        })

        const signal = this.signal
        await this.executeTask('deletePendingHighlights', async () => {
            const failures: unknown[] = []
            for (
                let item = this.highlightsToDelete.shift();
                item;
                item = this.highlightsToDelete.shift()
            ) {
                try {
                    await this.deleteHighlightPermanently(item)
                } catch (error) {
                    failures.push(error)
                    if (!signal.aborted) {
                        this.restoreHighlight(item)
                    }
                }
            }

            if (failures.length > 0) {
                const error = new AggregateError(
                    failures,
                    'Could not delete highlights.',
                )
                this.reportHighlightError({
                    error,
                    context: 'highlighting-tooltip:delete-pending-highlights',
                    message: 'Could not delete highlights.',
                })
                throw error
            }
        })
    }

    private deleteHighlightPermanently = async (item: HighlightHistoryItem) => {
        const { noteId } = item
        await this.deps.bgModules.pageInteractions.deleteAnnotation({
            annotationContentId: noteId,
        })

        const contentEntities = {
            ...(this.deps.globalLogic.state.contentEntities ?? {}),
        }
        delete contentEntities[noteId]

        const referencesByContentEntityId = {
            ...this.deps.globalLogic.state.referencesByContentEntityId,
        }
        for (const contentId of Object.keys(referencesByContentEntityId)) {
            const refs = referencesByContentEntityId[contentId]
            referencesByContentEntityId[contentId] = {
                contentEntityIds: filterContentEntityReferences(
                    refs.contentEntityIds,
                    (reference) => reference.id !== noteId,
                ),
                tagIds: refs.tagIds,
            }
        }

        this.deps.globalLogic.replaceContentEntityCache(
            contentEntities,
            referencesByContentEntityId,
        )
    }

    private executePendingDeletesDirectly = async () => {
        const flushPendingHighlights = (async () => {
            const { pendingDeletes } = this.state

            if (pendingDeletes.length === 0) {
                return
            }

            for (const item of pendingDeletes) {
                await this.deps.bgModules.pageInteractions.deleteAnnotation({
                    annotationContentId: item.noteId,
                })
            }
        })()
        await this.executeTask('flushPendingHighlights', async () => {
            await flushPendingHighlights
        })
        await flushPendingHighlights
    }

    handleUndo = () => {
        if (this.highlightHistory.length === 0) {
            return
        }

        const item = this.highlightHistory.pop()
        if (!item) {
            return
        }

        this.deps.globalLogic.plugins.highlightAnchoring.removeHighlight(
            item.selectorId,
        )

        const pendingDeletes = [...this.state.pendingDeletes, item]

        this.setState({
            isUndoTooltipVisible: true,
            pendingDeletes,
            undoCountdown: 10,
        })

        this.startCountdown()
    }

    handleRedo = () => {
        const { pendingDeletes } = this.state

        if (pendingDeletes.length === 0) {
            return
        }

        const item = pendingDeletes[pendingDeletes.length - 1]
        const remainingDeletes = pendingDeletes.slice(0, -1)

        this.restoreHighlight(item)

        if (remainingDeletes.length === 0) {
            this.clearUndoTimers()
            this.setState({
                isUndoTooltipVisible: false,
                pendingDeletes: [],
                undoCountdown: 0,
            })
        } else {
            this.setState({
                pendingDeletes: remainingDeletes,
                undoCountdown: 10,
            })
            this.startCountdown()
        }
    }

    private restoreHighlight(item: HighlightHistoryItem): void {
        const selectorEntities = getSelectorEntitiesFromContentEntities(
            this.deps.globalLogic.state.contentEntities ?? {},
        )
        const selector = selectorEntities[item.selectorId]

        if (selector) {
            this.deps.globalLogic.plugins.highlightAnchoring.renderHighlights([
                selector,
            ])
        }

        this.highlightHistory.push(item)
    }

    executeImmediateDelete = () => {
        this.executePendingDeletes()
    }

    private resetTooltipState(
        options: { clearBrowserSelection?: boolean } = {},
    ) {
        this.clearClickedHighlightSelection()
        this.clearPendingPdfImageSelection()
        if (options.clearBrowserSelection) {
            const selection = this.getOwnerWindow().getSelection()
            if (
                selection &&
                selection.rangeCount > 0 &&
                !this.isSelectionEventInsideEditor()
            ) {
                selection.removeAllRanges()
            }
        }

        this.setState({
            isOpen: false,
            selectionRange: null,
            clickedSelectorId: null,
            pendingPdfImageSelectionId: null,
            pendingPdfImageSelectionColor: null,
            isColorPickerOpen: false,
            isMoreMenuOpen: false,
        })
    }

    handleContentScriptEvent = (event: ExtUIEvent) => {
        if (event.type === 'highlightClicked') {
            void this.handleHighlightClick(event)
        }
        if (event.type === 'pdfImageSelectionStarted') {
            this.handlePdfImageSelectionStarted(event)
        }
        if (event.type === 'pdfImageSelectionMoved') {
            this.handlePdfImageSelectionMoved(event)
        }
        if (event.type === 'pdfImageSelectionDismissed') {
            this.handlePdfImageSelectionDismissed(event)
        }
        if (event.type === 'drawingSelectorDragStarted') {
            this.resetTooltipState()
        }
        if (event.type === 'contextMenuAddHighlight') {
            this.handleContextMenuAddHighlight()
        }
        if (event.type === 'contextMenuAddNote') {
            this.handleContextMenuAddNote()
        }
        if (event.type === 'contextMenuAskAI') {
            this.handleContextMenuAskAI()
        }
        if (event.type === 'autoHighlightModeToggleRequested') {
            this.toggleAutoHighlightMode()
        }
        if (event.type === 'shortcutTriggered') {
            if (
                getHighlightingTooltipShortcutConsumer(
                    this.currentInputs.events,
                ) !== this
            ) {
                return
            }
            this.handleShortcutTriggered(event)
        }
        if (event.type === 'page_urlChanged') {
            this.resetTooltipState({ clearBrowserSelection: true })
        }
    }

    handlePdfImageSelectionStarted = (event: {
        selectionId: string
        rect: DOMRectInit
        getLiveRect?: PdfTooltipRectResolver
        contextElement?: Element | null
    }) => {
        if (this.isTooltipBlockedForCurrentPage()) {
            return
        }
        this.clearClickedHighlightSelection()
        this.clearPendingPdfImageSelection()
        this.pendingPdfImageSelectionStartedAt = Date.now()

        const fakeRange = createPdfTooltipSelectionRange(event)

        this.setTooltipState({
            isOpen: true,
            selectionRange: fakeRange,
            clickedSelectorId: null,
            pendingPdfImageSelectionId: event.selectionId,
            pendingPdfImageSelectionColor: null,
            isColorPickerOpen: false,
        })
    }

    handlePdfImageSelectionMoved = (event: {
        selectionId: string
        rect: DOMRectInit
        getLiveRect?: PdfTooltipRectResolver
        contextElement?: Element | null
    }) => {
        if (this.state.pendingPdfImageSelectionId !== event.selectionId) {
            return
        }

        const fakeRange = createPdfTooltipSelectionRange(event)

        this.setTooltipState({
            selectionRange: fakeRange,
        })
    }

    handlePdfImageSelectionDismissed = (event: { selectionId: string }) => {
        if (this.state.pendingPdfImageSelectionId !== event.selectionId) {
            return
        }

        this.setTooltipState({
            isOpen: false,
            selectionRange: null,
            clickedSelectorId: null,
            pendingPdfImageSelectionId: null,
            pendingPdfImageSelectionColor: null,
            isColorPickerOpen: false,
            isMoreMenuOpen: false,
        })
    }

    handleHighlightClick = async (event: { contentId: string }) => {
        const signal = this.highlightClickRequest.start()
        if (this.isTooltipBlockedForCurrentPage()) {
            return
        }
        const { contentId } = event
        const highlightRange =
            this.deps.globalLogic.plugins.highlightAnchoring.selectHighlight(
                contentId,
                this.getOwnerDocument(),
            )

        if (highlightRange) {
            await this.currentInputs.events.emit({
                type: 'dashboardSelectorNoteViewRequested',
                selectorId: contentId,
            })
            if (signal.aborted) {
                return
            }
            await new Promise<void>((resolve) => {
                this.getOwnerWindow().requestAnimationFrame(() => resolve())
            })
            if (signal.aborted) {
                return
            }
            const currentHighlightRange =
                this.deps.globalLogic.plugins.highlightAnchoring.selectHighlight(
                    contentId,
                    this.getOwnerDocument(),
                ) ?? highlightRange
            this.setTooltipState({
                isOpen: true,
                selectionRange: currentHighlightRange,
                clickedSelectorId: contentId,
                canDeleteClickedSelector:
                    this.isSelectorOwnedByCurrentUser(contentId),
                pendingPdfImageSelectionId: null,
                pendingPdfImageSelectionColor: null,
                isColorPickerOpen: false,
            })
        }
    }

    setMessage = (message: string) => {
        this.setState({ message })
    }

    updateSelection = (
        selection: Selection | null,
        options: { commitAutoHighlight?: boolean } = {},
    ) => {
        if (
            !selection ||
            selection.rangeCount === 0 ||
            selection.isCollapsed ||
            selection.toString().trim().length === 0
        ) {
            if (this.state.isAutoHighlightActive) {
                this.setTooltipState({
                    isOpen: true,
                    clickedSelectorId: null,
                })
                return
            }
            this.setTooltipState({
                isOpen: false,
                selectionRange: null,
                clickedSelectorId: null,
            })
            return
        }

        const range = selection.getRangeAt(0).cloneRange()
        if (this.state.isAutoHighlightActive) {
            this.setTooltipState({
                isOpen: true,
                selectionRange: range,
                clickedSelectorId: null,
            })
            if (options.commitAutoHighlight === true) {
                void this.createAutoHighlight(range)
            }
            return
        }

        this.setTooltipState({
            isOpen: true,
            selectionRange: range,
            clickedSelectorId: null,
        })
    }

    getDefaultColor = (): number => {
        const settings = this.deps.globalLogic.plugins.settings.state.settings
        if (!settings?.highlightColors.localConfig.defaultColor) {
            return 1
        }
        return settings.highlightColors.localConfig.defaultColor
    }

    private getHighlightColorValue(colorId: number): string | undefined {
        const settings = this.deps.globalLogic.plugins.settings.state.settings
        const colors =
            settings?.highlightColors.config.colors ?? DEFAULT_HIGHLIGHT_COLORS
        const colorsArray = Array.isArray(colors)
            ? colors
            : Object.values(
                  colors as Record<
                      string,
                      { id: string; label: string; value: string }
                  >,
              )

        return colorsArray.find((color) => Number(color.id) === colorId)?.value
    }

    toggleColorPicker = () => {
        this.setState({
            isColorPickerOpen: !this.state.isColorPickerOpen,
        })
    }

    closeColorPicker = () => {
        this.setState({ isColorPickerOpen: false })
    }

    closeTooltip = (shiftKey: boolean) => {
        this.clearClickedHighlightSelection()
        this.clearPendingPdfImageSelection()
        if (shiftKey) {
            this.currentInputs.events.emitDetached({
                type: 'sidebarOpen',
                tab: 'settings',
                settingsSearchQuery: 'block',
            })
        }
        this.setState({
            isOpen: false,
            selectionRange: null,
            clickedSelectorId: null,
            pendingPdfImageSelectionId: null,
            pendingPdfImageSelectionColor: null,
            isDisabledForSession: true,
            isColorPickerOpen: false,
            isMoreMenuOpen: false,
        })
    }

    dismissTooltip = () => {
        this.clearClickedHighlightSelection()
        this.clearPendingPdfImageSelection()
        this.setState({
            isOpen: false,
            selectionRange: null,
            clickedSelectorId: null,
            pendingPdfImageSelectionId: null,
            pendingPdfImageSelectionColor: null,
            isColorPickerOpen: false,
            isMoreMenuOpen: false,
        })
    }

    closeTooltipByEscape = () => {
        this.wasJustClosedByEscape = true
        this.clearClickedHighlightSelection()
        this.clearPendingPdfImageSelection()
        this.setState({
            isOpen: false,
            selectionRange: null,
            clickedSelectorId: null,
            pendingPdfImageSelectionId: null,
            pendingPdfImageSelectionColor: null,
            isColorPickerOpen: false,
            isMoreMenuOpen: false,
        })
    }

    selectColor = async (colorId: number) => {
        try {
            const clickedSelectorId = this.state.clickedSelectorId
            const pendingPdfImageSelectionId =
                this.state.pendingPdfImageSelectionId
            this.setState({ isColorPickerOpen: false })
            if (pendingPdfImageSelectionId) {
                const colorValue = this.getHighlightColorValue(colorId)
                this.setState({
                    pendingPdfImageSelectionColor: colorId,
                })
                if (colorValue) {
                    this.currentInputs.events.emitDetached({
                        type: 'pdfImageSelectionColorChanged',
                        selectionId: pendingPdfImageSelectionId,
                        color: colorId,
                        colorValue,
                    })
                }
                return
            }
            if (clickedSelectorId) {
                await this.updateHighlightColor(clickedSelectorId, colorId)
            } else {
                await this.createHighlight({ color: colorId })
                await this.deps.globalLogic.plugins.settings.updateHighlightColorsConfig(
                    {
                        defaultColor: colorId,
                    },
                )
            }
        } catch (error) {
            this.deps.services.logger.error('Error selecting color', { error })
        }
    }

    private updateHighlightColor = async (
        selectorId: string,
        colorId: number,
    ) => {
        const signal = this.connectionSignal
        const contentEntities =
            this.deps.globalLogic.state.contentEntities ?? {}
        const selector = contentEntities[selectorId]

        if (!selector || selector.type !== 'selector') {
            return
        }

        const annotationData =
            this.deps.globalLogic.plugins.highlightAnchoring.findAnnotationBySelectorId(
                selectorId,
            )
        if (
            !annotationData &&
            selector.selector_type !== 'drawing' &&
            selector.selector_type !== 'image'
        ) {
            return
        }

        const updatedSelector = { ...selector, color: colorId }
        const updatedContentEntities = {
            ...contentEntities,
            [selectorId]: updatedSelector,
        }

        this.deps.globalLogic.replaceContentEntityCache(updatedContentEntities)

        this.deps.globalLogic.plugins.highlightAnchoring.refreshHighlightColors()
        await this.deps.bgModules.pageInteractions.updateSelector({
            selector: updatedSelector,
        })

        if (!signal.aborted) {
            this.closeColorPicker()
        }
    }

    private getAnnotationReferenceIds(annotation: AnnotationEntity): string[] {
        const referenceEntry =
            this.deps.globalLogic.state.referencesByContentEntityId[
                annotation.id
            ]
        const directReferenceIds = getContentEntityReferenceIds(
            referenceEntry?.contentEntityIds,
        )

        return getAnnotationReferenceContentIds({
            annotationContent: annotation.content,
            relatedContentIds:
                directReferenceIds.length > 0
                    ? directReferenceIds
                    : annotation.reference_content_ids,
        })
    }

    private findAnnotationsForSelector(selectorId: string): AnnotationEntity[] {
        const contentEntities =
            this.deps.globalLogic.state.contentEntities ?? {}

        return Object.values(contentEntities).filter(
            (entity): entity is AnnotationEntity =>
                entity?.type === 'annotation' &&
                this.getAnnotationReferenceIds(entity).includes(selectorId),
        )
    }

    private isSelectorOwnedByCurrentUser(selectorId: string): boolean {
        const currentUserId = this.deps.globalLogic.state.user?.id?.trim()
        if (!currentUserId) {
            return false
        }

        const selector =
            this.deps.globalLogic.state.contentEntities?.[selectorId]
        if (!selector || selector.type !== 'selector') {
            return false
        }

        if (selector.user_id?.trim() === currentUserId) {
            return true
        }

        return this.findAnnotationsForSelector(selectorId).some(
            (annotation) => annotation.user_id?.trim() === currentUserId,
        )
    }

    private annotationOnlyReferencesSelector(params: {
        annotation: AnnotationEntity
        selector: SelectorEntity
    }): boolean {
        const contentReferenceIds = extractMemexReferenceIdsFromJSONContent(
            params.annotation.content,
        )
        const referenceIds =
            contentReferenceIds.length > 0
                ? contentReferenceIds
                : this.getAnnotationReferenceIds(params.annotation).filter(
                      (referenceId) =>
                          referenceId !== params.selector.target_id,
                  )

        return (
            referenceIds.length === 1 && referenceIds[0] === params.selector.id
        )
    }

    private removeDeletedSelectorState(params: {
        selectorId: string
        annotationId?: string
    }): void {
        const deletedIds = new Set([
            params.selectorId,
            ...(params.annotationId ? [params.annotationId] : []),
        ])
        const contentEntities = {
            ...(this.deps.globalLogic.state.contentEntities ?? {}),
        }
        for (const deletedId of deletedIds) {
            delete contentEntities[deletedId]
        }

        const referencesByContentEntityId = {
            ...this.deps.globalLogic.state.referencesByContentEntityId,
        }
        for (const deletedId of deletedIds) {
            delete referencesByContentEntityId[deletedId]
        }
        for (const [contentId, references] of Object.entries(
            referencesByContentEntityId,
        )) {
            referencesByContentEntityId[contentId] = {
                contentEntityIds: filterContentEntityReferences(
                    references.contentEntityIds,
                    (reference) => !deletedIds.has(reference.id),
                ),
                tagIds: references.tagIds,
            }
        }

        this.deps.globalLogic.replaceContentEntityCache(
            contentEntities,
            referencesByContentEntityId,
        )
    }

    deleteHighlight = async () => {
        await this.executeTask('deleteHighlight', async () => {
            if (!this.state.clickedSelectorId) {
                return
            }

            const clickedSelectorId = this.state.clickedSelectorId
            if (!this.isSelectorOwnedByCurrentUser(clickedSelectorId)) {
                return
            }
            const clickedSelector = this.getClickedSelector()
            const currentUserId = this.deps.globalLogic.state.user?.id?.trim()
            const relatedAnnotations = this.findAnnotationsForSelector(
                clickedSelectorId,
            ).filter(
                (annotation) =>
                    !currentUserId ||
                    annotation.user_id?.trim() === currentUserId,
            )
            const annotationToDelete =
                clickedSelector &&
                relatedAnnotations.length === 1 &&
                this.annotationOnlyReferencesSelector({
                    annotation: relatedAnnotations[0],
                    selector: clickedSelector,
                })
                    ? relatedAnnotations[0]
                    : null

            try {
                await this.deps.bgModules.pageInteractions.deleteSelector({
                    selectorContentId: clickedSelectorId,
                })
                if (annotationToDelete) {
                    await this.deps.bgModules.pageInteractions.deleteAnnotation(
                        {
                            annotationContentId: annotationToDelete.id,
                        },
                    )
                }
            } catch (error) {
                this.deps.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'highlighting-tooltip:delete-highlight',
                        errorClass: 'red',
                    },
                })
                this.currentInputs.events.emitDetached({
                    type: 'showError',
                    errorCategory: 'red',
                    message:
                        'Error deleting highlight: ' + (error as Error).message,
                })
                throw error
            }

            this.deps.globalLogic.plugins.highlightAnchoring.removeHighlight(
                clickedSelectorId,
            )
            this.removeDeletedSelectorState({
                selectorId: clickedSelectorId,
                annotationId: annotationToDelete?.id,
            })

            this.setState({
                isOpen: false,
                selectionRange: null,
                clickedSelectorId: null,
                canDeleteClickedSelector: false,
                isColorPickerOpen: false,
            })
        })
    }

    openSettings = () => {
        this.closeColorPicker()
        this.currentInputs.events.emitDetached({
            type: 'sidebarOpen',
            tab: 'settings',
            settingsSearchQuery: 'Highlight Colors',
        })
    }

    private async processJSONContent(json: JSONContent): Promise<void> {
        const resolveUrl = (url: string): string => {
            if (!url || url.startsWith('data:')) {
                return url
            }
            try {
                return new URL(url, this.getOwnerDocument().baseURI).href
            } catch (e) {
                this.deps.services.logger.error('Failed to resolve URL', {
                    error: e,
                })
                return url
            }
        }

        const processNode = async (node: JSONContent) => {
            if (node.attrs) {
                if (node.attrs.src) {
                    node.attrs.src = resolveUrl(node.attrs.src)
                }
                if (node.attrs.href) {
                    node.attrs.href = resolveUrl(node.attrs.href)
                }
            }

            if (node.marks) {
                for (const mark of node.marks) {
                    if (mark.attrs?.href) {
                        mark.attrs.href = resolveUrl(mark.attrs.href)
                    }
                }
            }

            if (node.type === 'image' && node.attrs?.src) {
                const originalUrl = node.attrs.src
                const imageId =
                    await this.deps.bgModules.pageInteractions.generateContentId()
                const reportImageError = (error: unknown) => {
                    this.deps.services.logger.error(
                        'Failed to process image in highlight',
                        { error },
                    )
                    this.reportHighlightError({
                        error,
                        context: 'highlighting-tooltip:upload-formatted-image',
                        message: 'Could not save an image in the highlight.',
                    })
                }

                try {
                    const { bytesBase64, mimeType } =
                        await this.deps.services.contentExtraction.fetchImage(
                            originalUrl,
                        )
                    this.deps.globalLogic.addTempImageContentToCache({
                        imageId,
                        dataUrl: `data:${mimeType};base64,${bytesBase64}`,
                    })
                    node.attrs.contentId = imageId

                    // Upload in the background so the highlight can finish.
                    void this.deps.bgModules.imageSupport
                        .uploadImage({
                            id: imageId,
                            bytes: bytesBase64,
                            mimeType,
                            description: node.attrs.alt ?? '',
                            fileName: 'highlight-image.png',
                            isReference: true,
                            originalUrl,
                        })
                        .then((upload) => {
                            if (!upload.success) {
                                throw new Error(
                                    'Could not upload an image in the highlight.',
                                )
                            }
                        })
                        .catch(reportImageError)
                } catch (error) {
                    reportImageError(error)
                }
            }

            if (node.content) {
                for (const child of node.content) {
                    await processNode(child)
                }
            }
        }

        await processNode(json)
    }

    private async captureFormattedHighlight(
        range: Range,
    ): Promise<JSONContent> {
        const container = this.getOwnerDocument().createElement('div')
        container.appendChild(range.cloneContents())
        const html = container.innerHTML

        const { formattedHighlightHtmlToJson } =
            await import('./formatted-highlight-json')
        return formattedHighlightHtmlToJson(html)
    }

    createHighlight = async (
        props: {
            color?: number
            openEditor?: boolean
            addToActiveEditor?: boolean
            range?: Range
            renderImmediately?: boolean
            diagnosticTraceId?: string
        } = {},
    ) => {
        if (!this.isPageReadyForStorageOps()) {
            postMobileHotkeyDiagnostic({
                stage: 'highlight-create-rejected',
                runtimeId: props.diagnosticTraceId ?? 'highlight:missing-trace',
                traceId: props.diagnosticTraceId,
                details: { reason: 'page-not-ready' },
            })
            return
        }

        postMobileHotkeyDiagnostic({
            stage: 'highlight-create-started',
            runtimeId: props.diagnosticTraceId ?? 'highlight:overlay',
            traceId: props.diagnosticTraceId,
            details: {
                hasExplicitRange: props.range != null,
                renderImmediately: props.renderImmediately === true,
            },
        })

        const pendingPdfImageSelectionId = this.state.pendingPdfImageSelectionId
        if (pendingPdfImageSelectionId) {
            const defaultColor = this.getDefaultColor()
            const {
                color = props.color ??
                    this.state.pendingPdfImageSelectionColor ??
                    defaultColor,
                openEditor = false,
                addToActiveEditor = false,
            } = props
            this.currentInputs.events.emitDetached({
                type: 'pdfImageSelectionCreateRequested',
                selectionId: pendingPdfImageSelectionId,
                color,
                openEditor,
                addToActiveEditor,
            })
            this.setState({
                isOpen: false,
                selectionRange: null,
                clickedSelectorId: null,
                canDeleteClickedSelector: false,
                pendingPdfImageSelectionId: null,
                pendingPdfImageSelectionColor: null,
                isColorPickerOpen: false,
            })
            return
        }

        if (this.state.clickedSelectorId) {
            if (props.addToActiveEditor) {
                const clickedSelectorId = this.state.clickedSelectorId
                this.setState({
                    isOpen: false,
                    clickedSelectorId: null,
                })
                this.requestSelectorReferenceAdd({
                    selectorId: clickedSelectorId,
                    routing: 'last-active-editor',
                })
                return
            }

            if (props.openEditor) {
                const clickedSelectorId = this.state.clickedSelectorId
                this.setState({
                    isOpen: false,
                    clickedSelectorId: null,
                })
                this.requestSelectorReferenceAdd({
                    selectorId: clickedSelectorId,
                    routing: 'new-note',
                })
                return
            }
        }

        const currentContentEntity = resolveCurrentContentEntity(
            this.deps.globalLogic.state,
        )
        if (!currentContentEntity) {
            return
        }
        if (currentContentEntity.unsaved === true) {
            const isAllowed = this.deps.globalLogic.isActionAllowed({
                showPricingModal: true,
            })
            if (!isAllowed) {
                return
            }
        }

        const defaultColor = this.getDefaultColor()
        const {
            color = defaultColor,
            openEditor = false,
            addToActiveEditor = false,
        } = props
        const selection = this.getOwnerWindow().getSelection()
        const range =
            props.range ??
            (selection && selection.rangeCount > 0 && !selection.isCollapsed
                ? selection.getRangeAt(0)
                : this.state.selectionRange)

        if (!range || range.collapsed) {
            postMobileHotkeyDiagnostic({
                stage: 'highlight-create-rejected',
                runtimeId: props.diagnosticTraceId ?? 'highlight:missing-trace',
                traceId: props.diagnosticTraceId,
                details: { reason: 'no-selection' },
            })
            return
        }

        const formattedContent = await this.captureFormattedHighlight(range)

        const selector = props.renderImmediately
            ? await this.createAndRenderImmediateHighlight({
                  range,
                  color,
                  formattedContent,
              })
            : await this.deps.globalLogic.plugins.highlightAnchoring.addHighlight(
                  range,
                  true,
                  color,
                  formattedContent,
              )
        if (!selector) {
            throw new Error('Failed to create selector')
        }

        postMobileHotkeyDiagnostic({
            stage: 'highlight-selector-created',
            runtimeId: props.diagnosticTraceId ?? 'highlight:overlay',
            traceId: props.diagnosticTraceId,
        })

        await this.processJSONContent(formattedContent)

        if (selector) {
            this.deps.globalLogic.addContentEntitiesToCache([selector])
        }

        if (selection) {
            selection.removeAllRanges()
        }

        this.maybeCompleteOnboardingWebHighlight()

        const selectorId = selector.id

        if (addToActiveEditor) {
            this.setState({ isOpen: false, clickedSelectorId: null })
            this.requestSelectorReferenceAdd({
                selectorId,
                routing: 'last-active-editor',
            })
            return
        }

        this.setState({ isOpen: false, clickedSelectorId: null })

        if (openEditor) {
            this.requestSelectorReferenceAdd({
                selectorId,
                routing: 'new-note',
            })
            return
        }

        const content = {
            type: 'doc',
            content: [
                {
                    type: 'memex-reference',
                    attrs: {
                        contentId: selectorId,
                    },
                },
            ],
        }

        const noteId =
            await this.deps.globalLogic.generateContentId('annotation')
        if (!noteId) {
            return
        }

        this.highlightHistory.push({
            noteId,
            selectorId,
            timestamp: Date.now(),
        })

        postMobileHotkeyDiagnostic({
            stage: 'annotation-save-started',
            runtimeId: props.diagnosticTraceId ?? 'highlight:overlay',
            traceId: props.diagnosticTraceId,
        })
        await this.deps.globalLogic.saveNoteToPage(
            content,
            selector.target_id,
            noteId,
            false,
        )
        postMobileHotkeyDiagnostic({
            stage: 'annotation-save-completed',
            runtimeId: props.diagnosticTraceId ?? 'highlight:overlay',
            traceId: props.diagnosticTraceId,
        })
    }

    private reportHighlightError({
        error,
        context,
        message,
    }: {
        error: unknown
        context: string
        message: string
    }): void {
        this.deps.bgModules.errorHandling.events.emitDetached({
            type: 'captureError',
            error,
            options: { context, errorClass: 'red' },
        })
        this.currentInputs.events.emitDetached({
            type: 'showError',
            errorCategory: 'red',
            message,
        })
    }

    private createAndRenderImmediateHighlight = async ({
        range,
        color,
        formattedContent,
    }: {
        range: Range
        color: number
        formattedContent: JSONContent
    }): Promise<TextSelectorEntity | null> => {
        const selector =
            await this.deps.globalLogic.plugins.highlightAnchoring.addHighlight(
                range,
                false,
                color,
                formattedContent,
            )
        if (!selector) {
            return null
        }

        this.renderImmediateHighlightRange(selector, range)
        this.deps.globalLogic.addContentEntitiesToCache([selector])

        return selector
    }

    private renderImmediateHighlightRange(
        selector: TextSelectorEntity,
        range: Range,
    ): void {
        const renderedHighlights =
            this.deps.globalLogic.plugins.highlightAnchoring.state
                .renderedHighlights
        const existingHighlights = renderedHighlights.get(selector.id) ?? []
        if (existingHighlights.length > 0) {
            this.deps.services.annotations.removeHighlights(existingHighlights)
        }

        const colorValue =
            this.deps.globalLogic.plugins.highlightAnchoring.resolveSelectorColor(
                selector,
            )
        if (!colorValue) {
            return
        }

        const highlights = this.deps.services.annotations.renderHighlightRange(
            selector.id,
            colorValue,
            range,
            {
                onPostClick: () => {
                    this.currentInputs.events.emitDetached({
                        type: 'highlightClicked',
                        contentId: selector.id,
                    })
                },
            },
        )
        const nextRenderedHighlights = new Map(renderedHighlights)
        nextRenderedHighlights.set(selector.id, highlights)
        this.deps.globalLogic.plugins.highlightAnchoring.setRenderedHighlights(
            nextRenderedHighlights,
        )
    }

    askAI = async (params: { source?: AskAISource } = {}) => {
        if (!this.isPageReadyForStorageOps()) {
            return
        }

        const pendingPdfImageSelectionId = this.state.pendingPdfImageSelectionId
        if (pendingPdfImageSelectionId) {
            this.currentInputs.events.emitDetached({
                type: 'pdfImageSelectionCreateRequested',
                selectionId: pendingPdfImageSelectionId,
                color:
                    this.state.pendingPdfImageSelectionColor ??
                    this.getDefaultColor(),
                addToAi: true,
                aiEditorId: this.getPreferredAiEditorId(),
            })
            this.maybeCompleteOnboardingWebAskAIFromTooltip(params.source)
            this.setState({
                isOpen: false,
                selectionRange: null,
                clickedSelectorId: null,
                canDeleteClickedSelector: false,
                pendingPdfImageSelectionId: null,
                pendingPdfImageSelectionColor: null,
                isColorPickerOpen: false,
            })
            return
        }

        if (this.state.clickedSelectorId) {
            const selectorEntities = getSelectorEntitiesFromContentEntities(
                this.deps.globalLogic.state.contentEntities ?? {},
            )
            const selector = selectorEntities[this.state.clickedSelectorId]
            if (selector) {
                const selectorId = selector.id

                this.currentInputs.events.emitDetached({
                    type: 'sidebarOpen',
                    tab: 'summarize',
                    initEditor: {
                        editorId: this.getPreferredAiEditorId(),
                        'memex-reference': {
                            contentId: selectorId,
                        },
                    },
                })

                this.maybeCompleteOnboardingWebAskAIFromTooltip(params.source)
                this.setState({ isOpen: false, clickedSelectorId: null })
                return
            }
        }

        const selection = this.getOwnerWindow().getSelection()
        const range =
            selection && selection.rangeCount > 0 && !selection.isCollapsed
                ? selection.getRangeAt(0)
                : this.state.selectionRange

        if (!range || range.collapsed) {
            return
        }

        const selector =
            await this.deps.globalLogic.plugins.highlightAnchoring.addHighlight(
                range,
                false,
            )
        if (!selector) {
            return
        }
        this.deps.globalLogic.addContentEntitiesToCache([
            { ...selector, unsaved: true },
        ])
        const selectorId = selector.id

        this.currentInputs.events.emitDetached({
            type: 'sidebarOpen',
            tab: 'summarize',
            initEditor: {
                editorId: this.getPreferredAiEditorId(),
                'memex-reference': {
                    contentId: selectorId,
                },
            },
        })

        this.maybeCompleteOnboardingWebAskAIFromTooltip(params.source)

        if (selection) {
            selection.removeAllRanges()
        }
        this.setState({ isOpen: false, clickedSelectorId: null })
    }

    handleContextMenuAddHighlight = async () => {
        const selection = this.getOwnerWindow().getSelection()
        if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
            return
        }
        await this.createHighlight()
    }

    handleContextMenuAddNote = async () => {
        const selection = this.getOwnerWindow().getSelection()
        if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
            return
        }
        await this.createHighlight({ openEditor: true })
    }

    handleContextMenuAskAI = async () => {
        const selection = this.getOwnerWindow().getSelection()
        if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
            return
        }
        await this.askAI({ source: 'context-menu' })
    }

    private handleKeyboardShortcut = (event: KeyboardEvent) => {
        this.trackModifierKeys(event)

        if (isInsideEditor(event, this.getOwnerDocument())) {
            return
        }

        const isMac = navigator.platform.toUpperCase().indexOf('MAC') >= 0
        const isMeta = isMac ? event.metaKey : event.ctrlKey
        const isShift = event.shiftKey

        if (
            event.key === 'Escape' &&
            !isMeta &&
            !event.altKey &&
            !event.ctrlKey
        ) {
            if (this.state.isOpen || this.state.isMoreMenuOpen) {
                event.preventDefault()
                event.stopPropagation()
                if (isShift) {
                    this.closeTooltip(false)
                } else {
                    this.closeTooltipByEscape()
                }
            }
            return
        }

        if (
            event.key === 'Backspace' &&
            !isMeta &&
            !isShift &&
            !event.altKey &&
            this.state.clickedSelectorId &&
            this.state.canDeleteClickedSelector
        ) {
            event.preventDefault()
            event.stopPropagation()
            void this.deleteHighlight()
            return
        }

        if (
            isMeta &&
            (event.key === 'z' || event.code === 'KeyZ') &&
            !isShift &&
            this.highlightHistory.length > 0
        ) {
            event.preventDefault()
            event.stopPropagation()
            this.handleUndo()
            return
        }

        if (
            isMeta &&
            (event.key === 'z' || event.code === 'KeyZ') &&
            isShift &&
            this.state.pendingDeletes.length > 0
        ) {
            event.preventDefault()
            event.stopPropagation()
            this.handleRedo()
            return
        }

        // With the tooltip open, 1-9 select a color for a clicked highlight
        // or a text selection without a pending PDF image selection.
        if (
            !isMeta &&
            !isShift &&
            event.key >= '1' &&
            event.key <= '9' &&
            this.state.isOpen &&
            ((this.state.selectionRange != null &&
                this.state.pendingPdfImageSelectionId == null) ||
                this.state.clickedSelectorId != null)
        ) {
            event.preventDefault()
            event.stopPropagation()
            const colorIndex = parseInt(event.key, 10) - 1
            this.handleNumberKeyColorSelection(colorIndex)
            return
        }
    }

    handleShortcutTriggered = async (event: {
        shortcutId: string
        diagnosticTraceId?: string
    }) => {
        postMobileHotkeyDiagnostic({
            stage: 'tooltip-event-received',
            runtimeId: this.diagnosticRuntimeId,
            traceId: event.diagnosticTraceId,
            shortcutId: event.shortcutId,
        })
        if (!this.isPageReadyForStorageOps()) {
            return
        }

        const { shortcutId } = event

        switch (shortcutId) {
            case 'createHighlight':
                if (
                    !this.state.pendingPdfImageSelectionId &&
                    !this.getLiveTextSelectionRange()
                ) {
                    await this.handleNoSelectionHighlightShortcut()
                    return
                }
                await this.createHighlight({
                    diagnosticTraceId: event.diagnosticTraceId,
                })
                break
            case 'createAnnotation':
                if (
                    !this.state.pendingPdfImageSelectionId &&
                    !this.getLiveTextSelectionRange()
                ) {
                    this.handleNoSelectionAnnotationShortcut()
                    return
                }
                await this.createHighlight({
                    openEditor: true,
                    diagnosticTraceId: event.diagnosticTraceId,
                })
                break
            case 'askAI':
            case 'askAi':
                await this.askAI({ source: 'shortcut' })
                break
            case 'search':
                await this.openSearchWithSelection()
                break
        }
    }

    private createAutoHighlight = async (range: Range): Promise<void> => {
        const signal = this.connectionSignal
        const creationRange = range.cloneRange()
        await this.createHighlight({
            range: creationRange,
            renderImmediately: true,
        })

        if (signal.aborted || !this.state.isAutoHighlightActive) {
            return
        }

        this.setState({
            isOpen: true,
            selectionRange: range,
            clickedSelectorId: null,
            pendingPdfImageSelectionId: null,
            pendingPdfImageSelectionColor: null,
            isColorPickerOpen: false,
        })
    }

    openSearchWithSelection = async () => {
        const selection = this.getOwnerWindow().getSelection()
        const range =
            selection && selection.rangeCount > 0 && !selection.isCollapsed
                ? selection.getRangeAt(0)
                : this.state.selectionRange

        if (!range || range.collapsed) {
            this.currentInputs.events.emitDetached({
                type: 'sidebarOpen',
                tab: 'search',
            })
            return
        }

        const selectedText = range.toString().trim()
        if (selection) {
            selection.removeAllRanges()
        }
        this.setState({ isOpen: false })

        this.currentInputs.events.emitDetached({
            type: 'sidebarOpen',
            tab: 'search',
            searchQuery: selectedText,
        })
    }

    private handleNumberKeyColorSelection = async (colorIndex: number) => {
        const settings = this.deps.globalLogic.plugins.settings.state.settings

        const colors =
            settings?.highlightColors?.config?.colors ??
            DEFAULT_HIGHLIGHT_COLORS
        const colorsArray = Array.isArray(colors)
            ? colors
            : Object.values(
                  colors as Record<
                      string,
                      { id: string; label: string; value: string }
                  >,
              )

        if (colorIndex < 0 || colorIndex >= colorsArray.length) {
            return
        }

        const selectedColor = colorsArray[colorIndex]
        const colorId = Number(selectedColor.id)

        try {
            await this.selectColor(colorId)
        } catch (error) {
            this.deps.services.logger.error(
                'Error selecting color with number key',
                { error },
            )
        }
    }
}
