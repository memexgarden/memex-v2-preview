import { toastManager } from '@/features/core/ui/coss/toast'
import { Logic } from '@app/common/features/core/logic/logic'
import { ResultCardHoverControlsLogic } from './result-card-hover-controls-logic'
import { MenuCreateHandle } from '@/features/core/ui/components/responsive-menu'
import {
    createElementRef,
    type CardDragEvent as DragEvent,
    type CardKeyboardEvent as KeyboardEvent,
    type CardMouseEvent as MouseEvent,
    type CardPointerEvent as PointerEvent,
    type CardTouchEvent as TouchEvent,
} from './shell-event-types'
import { populateResultCardDragTransfer } from './card-drag-start'
import type {
    ContentEntity,
    TagEntity,
} from '@app/common/features/page-interactions/types'
import {
    buildLoadedContentEntityCacheEntries,
    getCanonicalContentEntityId,
} from '@/ui-scripts/content-entity-cache'
import type { ExtUIContextType } from '@/ui-scripts/types'
import type { SearchResultEntity } from '../search-container/logic'
import { requestMobileNativeVibration } from '@/features/mobile-browser/mobile-native-vibration'
import { copyTextToClipboard } from '@/utils/clipboard'
import {
    openUrlInMobileAppWebView,
    openUrlInNewBrowserTab,
    openUrlViaNativeOptions,
    showImageInMobileNativeFullscreen,
} from './utils/mobile-open'
import { buildResultCardNotesClipboardText } from './result-card-notes-copy'
import {
    getResultTemplateSetting,
    normalizeResultTemplateSettings,
    type ResultTemplateSettings,
} from '@app/common/features/result-templates'
import { SETTINGS_CONFIG } from '@app/common/features/users/types'
import { getResultCardTextClampHeight } from './shrink-utils'
import {
    ANNOTATION_REFERENCE_PREVIEW_HEIGHT_PX,
    ANNOTATION_RESULT_CARD_COLLAPSED_CONTENT_HEIGHT_PX,
    IMAGE_NATIVE_FULLSCREEN_TARGET_ATTRIBUTE,
    RESULT_CARD_COLLAPSED_CONTENT_HEIGHT_PX,
} from './constants'
import { observeResize } from '@/features/core/logic/observe-resize'
import { resolveEntityFromCache } from '@/utils/content-entity'
import type { MemexResultCardTransferData } from '@/features/obsidian/types'
import {
    lazyContentEntityTagPickerOverlay,
    lazyMobileShareFlow,
    lazyResultCardActionMenu,
    lazyResultCardMobileActionSheet,
    lazyResultCardTemplateEditor,
    lazyResultCardTransfer,
    lazyTagPicker,
    preloadResultCardInteractiveModules,
} from '@/ui-scripts/lazy-ui-modules'
import {
    isBrowserModifiedClick,
    isResultCardInteractiveTarget,
    isResultCardLinkTarget,
    isResultCardMobileActionTarget,
    getImageNativeFullscreenDetailsFromTarget,
    isResultCardDragExcludedTarget,
    isResultCardDragHandleTarget,
    getEventClientPoint,
} from './card-event-targets'
import {
    resultCardShrinkMeasurementCache,
    setResultCardShrinkMeasurementCacheEntry,
    getElementContentHeight,
    getRenderedElementHeight,
    withUnclampedResultCardMeasurement,
    getNaturalCardHeight,
    saveResultCardScrollPosition,
    scrollElementToStoredOrFallbackTopOffset,
    shouldReduceMotion,
    getNestedFixedCollapsedOverflowHeight,
} from './card-measurement'
import type { ShrinkMeasurementResult } from './card-measurement'
import { getMissingQuotedContentReference } from './result-card-references'
import {
    applyQuotedTweetExpansionState,
    type ResultCardActions,
    type ResultCardLogicState,
    type ResultCardLogicDependencies,
    type ResultCardSettingsLogic,
    type ResultCardShrinkMeasurementParams,
    type ResultCardCopyActionContext,
} from './logic-state'
import { createResultCardMountState } from './mount-state'
import { loadChatGptAvailability } from './chatgpt-availability'
import { schedulePostPaintShrinkMeasurement } from './utils/shrink-measurement'
import { isKeyboardEventFromEditableTarget } from './utils/keyboard-shortcuts'
const MOBILE_ACTION_SHEET_DISMISS_ARM_DELAY_MS = 180
const CARD_LONG_PRESS_ACTION_MENU_DELAY_MS = 550
const CARD_LONG_PRESS_CANCEL_DISTANCE_PX = 10
const CARD_LONG_PRESS_VIBRATION_PATTERN_MS = 35
const SHRINK_OVERFLOW_TOLERANCE_PX = 2
const HEIGHT_SETTLE_ANIMATION_MIN_DELTA_PX = 2

export class ResultCardShellLogic extends Logic<
    object & { initialInputs: ResultCardLogicDependencies },
    ResultCardLogicState,
    never,
    {
        hoverControls: ResultCardHoverControlsLogic
    }
> {
    tagButtonRef = createElementRef<HTMLButtonElement>()
    actionMenuTriggerRef = createElementRef<HTMLElement>()
    /** Ties the card's detached `MenuTrigger` to its action menu root. */
    readonly actionMenuHandle = MenuCreateHandle()
    unsortedPillRef = createElementRef<HTMLElement>()
    firstTagPillRef = createElementRef<HTMLElement>()
    private streamedTagGroupHeight: number | null = null
    cardRef = createElementRef<HTMLDivElement>()
    private cardFrameBinding: {
        onFrameElementChange:
            | ((element: HTMLDivElement | null) => void)
            | undefined
        callback: (element: HTMLDivElement | null) => void
    } | null = null

    getCardFrameRef(
        onFrameElementChange?: (element: HTMLDivElement | null) => void,
    ) {
        if (
            this.cardFrameBinding == null ||
            this.cardFrameBinding.onFrameElementChange !== onFrameElementChange
        ) {
            this.cardFrameBinding = {
                onFrameElementChange,
                callback: (element) => {
                    this.setCardElement(element)
                    onFrameElementChange?.(element)
                },
            }
        }
        return this.cardFrameBinding.callback
    }
    contentRef = createElementRef<HTMLDivElement>()
    textContentRef = createElementRef<HTMLDivElement>()
    textBodyRef = createElementRef<HTMLDivElement>()

    private mobileSheetTouchStartY: number | null = null
    private mobileActionSheetOpenedAt = 0
    private suppressUnderlyingClickUntil = 0
    private suppressUnderlyingClickTimeout: number | null = null
    private copyFeedbackTimeout: number | null = null
    private suppressNextCardClick = false
    private suppressNextCardClickTimeout: number | null = null
    private activeShrinkMeasurementKey: string | null = null
    private cancelCardHeightAnimationFrame: (() => void) | null = null
    private collapseScrollAnimationFrame: number | null = null
    private cardLongPressActionMenuTimeout: number | null = null
    private cardLongPressStartPoint: { x: number; y: number } | null = null
    private cardDragGateElement: HTMLDivElement | null = null
    private restoreCardDraggable: (() => void) | null = null
    private pendingSelectableContentGestureCleanup: (() => void) | null = null
    readonly pendingQuoteTweetLoads: Record<
        string,
        Promise<Record<string, ContentEntity>>
    > = {}
    readonly selectPointerDownHandledRef = { current: false }
    readonly didRunKeyboardHoverSelectActionRef = { current: false }
    readonly isKeyboardHoverSelectKeyPressedRef = { current: false }
    readonly notesPointerDownHandledRef = { current: false }

    loadNotesForCopy = async (params: {
        globalLogic: ExtUIContextType['globalLogic'] | undefined
        contentId: string
    }): Promise<void> => {
        await params.globalLogic?.loadNotesForContentId(params.contentId)
    }

    loadContentEntitiesForCopy = async (params: {
        bgModules: ExtUIContextType['bgModules']
        contentIds: string[]
        fields: readonly string[]
        addContentEntitiesToCache:
            | ((entities: ContentEntity[]) => void)
            | undefined
    }): Promise<ContentEntity[]> => {
        try {
            const loadedEntities =
                await params.bgModules.pageInteractions.getContentEntities({
                    contentIds: params.contentIds,
                    includeTranscript: params.fields.includes('transcript'),
                })
            params.addContentEntitiesToCache?.(loadedEntities)
            return loadedEntities
        } catch (error) {
            params.bgModules.errorHandling.events.emitDetached({
                type: 'captureError',
                error,
                options: {
                    context: 'result-card-copy-hydration-failed',
                    errorClass: 'yellow',
                },
            })
            toastManager.add({
                type: 'error',
                title: 'Could not load all fields for the copy',
            })
            return []
        }
    }

    setSelectPointerDownHandled = (value: boolean) => {
        this.selectPointerDownHandledRef.current = value
    }

    setDidRunKeyboardHoverSelectAction = (value: boolean) => {
        this.didRunKeyboardHoverSelectActionRef.current = value
    }

    resetKeyboardHoverSelectShortcut = (): void => {
        this.setKeyboardHoverSelectKeyPressed(false)
        this.setDidRunKeyboardHoverSelectAction(false)
    }

    setKeyboardHoverSelectKeyPressed = (value: boolean) => {
        this.isKeyboardHoverSelectKeyPressedRef.current = value
    }

    setNotesPointerDownHandled = (value: boolean) => {
        this.notesPointerDownHandledRef.current = value
    }

    setTagButtonElement = (element: HTMLButtonElement | null) => {
        this.tagButtonRef.current = element
    }

    /** Render follows the trigger only while the menu is open. */
    setActionMenuTriggerElement = (element: HTMLElement | null) => {
        this.actionMenuTriggerRef.current = element
        if (this.state.isActionMenuOpen) {
            this.setState({ actionMenuTriggerElement: element })
        }
    }

    setUnsortedPillElement = (element: HTMLElement | null) => {
        this.unsortedPillRef.current = element
    }

    setFirstTagPillElement = (element: HTMLElement | null) => {
        this.firstTagPillRef.current = element
    }

    observeStreamedTagLayout = (onHeightChange: () => void) => {
        const pill = this.firstTagPillRef.current
        const group = pill?.parentElement
        if (pill == null || group == null) {
            if (this.streamedTagGroupHeight !== 0) {
                this.streamedTagGroupHeight = 0
                onHeightChange()
            }
            return
        }
        let groupHeight = 0
        let pillHeight = 0
        return observeResize([group, pill], (entries) => {
            for (const entry of entries) {
                const height = Math.round(
                    entry.borderBoxSize[0]?.blockSize ??
                        entry.contentRect.height,
                )
                if (entry.target === pill) pillHeight = height
                if (entry.target === group) groupHeight = height
            }
            if (pillHeight === 0 || groupHeight === 0) return
            const wrappedHeight =
                groupHeight >= 2 * pillHeight ? groupHeight : null
            if (wrappedHeight === this.streamedTagGroupHeight) return
            this.streamedTagGroupHeight = wrappedHeight
            onHeightChange()
        })
    }

    setCardElement = (element: HTMLDivElement | null) => {
        this.restoreCardDraggable?.()
        if (this.cardDragGateElement != null) {
            delete this.cardDragGateElement.dataset
                .resultCardSelectableContentGesture
            this.cardDragGateElement.removeEventListener(
                'pointerdown',
                this.handleNativeCardDragGate,
                true,
            )
            this.cardDragGateElement.removeEventListener(
                'mousedown',
                this.handleNativeCardDragGate,
                true,
            )
        }

        this.cardRef.current = element
        this.cardDragGateElement = element

        if (element != null) {
            element.addEventListener(
                'pointerdown',
                this.handleNativeCardDragGate,
                true,
            )
            element.addEventListener(
                'mousedown',
                this.handleNativeCardDragGate,
                true,
            )
        }
    }

    setContentElement = (element: HTMLDivElement | null) => {
        this.contentRef.current = element
    }

    setTextContentElement = (element: HTMLDivElement | null) => {
        this.textContentRef.current = element
    }

    setTextBodyElement = (element: HTMLDivElement | null) => {
        this.textBodyRef.current = element
    }

    protected async onCleanup(): Promise<void> {
        this.clearTransientTimeouts()
    }

    constructor(deps: object & { initialInputs: ResultCardLogicDependencies }) {
        super({
            deps,
            initialState: createResultCardMountState(deps.initialInputs),
            plugins: {
                hoverControls: () => new ResultCardHoverControlsLogic({}),
            },
        })
        if (!this.state.isShrinkMeasurementPending) {
            this.activeShrinkMeasurementKey =
                deps.initialInputs.initialShrinkMeasurement?.measurementKey ??
                null
        }
    }

    protected async onInitialize(): Promise<void> {
        if (this.currentInputs.isSelected) {
            this.preloadInteractiveModules()
        }
        const composer = this.currentInputs.chatgptComposer
        if (composer == null || this.state.canAddToChatGpt) {
            return
        }
        try {
            const canAddToChatGpt = await loadChatGptAvailability(composer)
            if (!this.signal.aborted) {
                this.setState({ canAddToChatGpt })
            }
        } catch (error) {
            console.error('Could not check the ChatGPT composer', error)
        }
    }

    private reportInteractivePreloadError = (
        error: unknown,
        context: string,
    ): void => {
        this.currentInputs.errorHandling?.events.emitDetached({
            type: 'captureError',
            error,
            options: {
                context,
                errorClass: 'yellow',
            },
        })
    }

    preloadInteractiveModules = (): void => {
        preloadResultCardInteractiveModules({
            usesTouchOverlays: this.currentInputs.usesTouchOverlays,
            includeAnnotationEditor:
                this.currentInputs.entity.type === 'annotation',
            onError: this.reportInteractivePreloadError,
        })
    }

    handleCardFocus = (): void => {
        this.plugins.hoverControls.mountControls()
        this.preloadInteractiveModules()
    }

    addToChatGpt = async (params: {
        title: string
        transferInput: {
            userId: string | undefined
            tagEntitiesById: Record<string, TagEntity>
            contentEntitiesById: Record<string, ContentEntity>
            referencesByContentEntityId: ExtUIContextType['globalState']['referencesByContentEntityId']
            resultTemplateSettings: ResultTemplateSettings
        }
    }): Promise<void> => {
        if (!this.state.canAddToChatGpt) {
            return
        }
        await this.executeTask('addToChatGpt', async () => {
            try {
                const { buildObsidianResultCardTransferData } =
                    await lazyResultCardTransfer.load()
                if (this.signal.aborted) {
                    return
                }
                const transferData = buildObsidianResultCardTransferData(
                    {
                        entity: this.currentInputs.entity,
                        ...params.transferInput,
                    },
                    this.currentInputs.runtimeConfig,
                )
                await this.currentInputs.chatgptComposer!.addReference({
                    id: this.currentInputs.entity.id,
                    title: params.title,
                    metadata: transferData.templateMetadata,
                })
            } catch (error) {
                this.currentInputs.errorHandling?.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'result-card:add-to-chatgpt',
                        errorClass: 'yellow',
                    },
                })
                const message =
                    error instanceof Error
                        ? error.message
                        : 'Could not add this item to ChatGPT.'
                this.currentInputs.showComposerError?.(message)
                throw new Error(message)
            }
        })
    }

    setResultCardHovered = (isResultCardHovered: boolean): void => {
        this.plugins.hoverControls.setHovered(isResultCardHovered)
        if (isResultCardHovered) {
            this.preloadInteractiveModules()
        }
    }

    mergeLoadedContentEntities = (
        loadedContentEntitiesById: Record<string, ContentEntity>,
    ): void => {
        this.setState({
            loadedContentEntitiesById: {
                ...this.state.loadedContentEntitiesById,
                ...loadedContentEntitiesById,
            },
        })
    }

    loadMissingQuotedContentForTransfer = async (params: {
        missingQuotedContent: {
            id: string
            expectedType: 'twitter' | 'linkedin'
            label: string
        }
        contentEntitiesById: Record<string, ContentEntity>
        addContentEntitiesToCache:
            | ((entities: ContentEntity[]) => void)
            | undefined
        createLoad: () => Promise<Record<string, ContentEntity>>
    }): Promise<Record<string, ContentEntity>> => {
        const {
            missingQuotedContent,
            contentEntitiesById,
            addContentEntitiesToCache,
        } = params
        const existingLoad =
            this.pendingQuoteTweetLoads[missingQuotedContent.id]
        const quoteContentLoad = existingLoad ?? params.createLoad()
        this.pendingQuoteTweetLoads[missingQuotedContent.id] = quoteContentLoad
        try {
            const loadedContentEntitiesById = await quoteContentLoad
            const loadedQuotedEntity = resolveEntityFromCache(
                loadedContentEntitiesById,
                missingQuotedContent.id,
            )
            if (
                loadedQuotedEntity?.type !== missingQuotedContent.expectedType
            ) {
                return contentEntitiesById
            }
            const loadedContentEntities = Array.from(
                new Set(Object.values(loadedContentEntitiesById)),
            )
            addContentEntitiesToCache?.(loadedContentEntities)
            this.mergeLoadedContentEntities(loadedContentEntitiesById)
            return {
                ...contentEntitiesById,
                ...loadedContentEntitiesById,
            }
        } catch (error) {
            console.error(
                `Failed to load ${missingQuotedContent.label} for Obsidian result card payload`,
                error,
            )
            return contentEntitiesById
        } finally {
            if (
                this.pendingQuoteTweetLoads[missingQuotedContent.id] ===
                quoteContentLoad
            ) {
                delete this.pendingQuoteTweetLoads[missingQuotedContent.id]
            }
        }
    }

    protected onInputsChange(
        previous: Readonly<ResultCardLogicDependencies>,
    ): void {
        if (!previous.isSelected && this.currentInputs.isSelected) {
            this.preloadInteractiveModules()
        }
        this.commitState({})
        this.collapseIfExpandControlsDisabled()
    }

    private collapseIfExpandControlsDisabled(): void {
        if (
            this.state.isCardExpanded &&
            this.currentInputs.disableExpandControls === true
        ) {
            this.collapseCard()
        }
    }

    private commitState(updates: Partial<ResultCardLogicState>) {
        const previousState = this.state
        const nextUpdates = applyQuotedTweetExpansionState(
            previousState,
            updates,
            this.currentInputs,
        )
        if (Object.keys(nextUpdates).length === 0) {
            return
        }

        const nextState = { ...previousState, ...nextUpdates }
        this.setState(nextUpdates)

        if (
            previousState.isMobileActionSheetOpen !==
            nextState.isMobileActionSheetOpen
        ) {
            this.mobileActionSheetOpenedAt = nextState.isMobileActionSheetOpen
                ? Date.now()
                : 0
        }
    }

    suppressUnderlyingClick = (event: globalThis.MouseEvent): void => {
        if (
            Date.now() > this.suppressUnderlyingClickUntil ||
            event
                .composedPath()
                .some(
                    (target) =>
                        target instanceof Element &&
                        target.getAttribute('data-memex-overlay') === 'true',
                )
        ) {
            return
        }
        event.preventDefault()
        event.stopPropagation()
        event.stopImmediatePropagation()
    }

    clearCopyFeedbackTimeout = () => {
        if (this.copyFeedbackTimeout != null) {
            window.clearTimeout(this.copyFeedbackTimeout)
            this.copyFeedbackTimeout = null
        }
    }

    private clearSuppressNextCardClickTimeout = () => {
        if (this.suppressNextCardClickTimeout != null) {
            window.clearTimeout(this.suppressNextCardClickTimeout)
            this.suppressNextCardClickTimeout = null
        }
    }

    private clearUnderlyingClickSuppressionTimeout = () => {
        if (this.suppressUnderlyingClickTimeout != null) {
            window.clearTimeout(this.suppressUnderlyingClickTimeout)
            this.suppressUnderlyingClickTimeout = null
        }
    }

    private clearCardHeightAnimationFrame = () => {
        this.cancelCardHeightAnimationFrame?.()
        this.cancelCardHeightAnimationFrame = null
    }

    private clearCollapseScrollAnimationFrame = () => {
        if (this.collapseScrollAnimationFrame != null) {
            window.cancelAnimationFrame(this.collapseScrollAnimationFrame)
            this.collapseScrollAnimationFrame = null
        }
    }

    private clearCardLongPressActionMenuTimeout = () => {
        if (this.cardLongPressActionMenuTimeout != null) {
            window.clearTimeout(this.cardLongPressActionMenuTimeout)
            this.cardLongPressActionMenuTimeout = null
        }
        this.cardLongPressStartPoint = null
    }

    clearTransientTimeouts = () => {
        this.clearCopyFeedbackTimeout()
        this.clearSuppressNextCardClickTimeout()
        this.clearUnderlyingClickSuppressionTimeout()
        this.clearCardHeightAnimationFrame()
        this.clearCollapseScrollAnimationFrame()
        this.clearCardLongPressActionMenuTimeout()
        this.restoreCardDraggable?.()
        this.pendingSelectableContentGestureCleanup?.()
        this.pendingSelectableContentGestureCleanup = null
    }

    private armNextCardClickSuppression = (timeoutMs = 0) => {
        this.suppressNextCardClick = true
        this.clearSuppressNextCardClickTimeout()
        this.suppressNextCardClickTimeout = window.setTimeout(() => {
            this.suppressNextCardClick = false
            this.suppressNextCardClickTimeout = null
        }, timeoutMs)
    }

    private armUnderlyingClickSuppression = () => {
        this.suppressUnderlyingClickUntil = Date.now() + 400
        this.clearUnderlyingClickSuppressionTimeout()
        this.commitState({ isSuppressingUnderlyingClick: true })
        this.suppressUnderlyingClickTimeout = window.setTimeout(() => {
            this.suppressUnderlyingClickTimeout = null
            this.suppressUnderlyingClickUntil = 0
            this.commitState({ isSuppressingUnderlyingClick: false })
        }, 400)
    }

    private resolveTagPickerTargetPlacement = (
        anchor: ResultCardLogicState['tagPickerAnchor'],
    ): {
        target: HTMLElement | null
        placement: ResultCardLogicState['resolvedTagPickerPlacement']
    } => {
        const buttonTarget = this.tagButtonRef.current
        const target =
            anchor === 'footer'
                ? (this.unsortedPillRef.current ??
                  this.firstTagPillRef.current ??
                  buttonTarget)
                : buttonTarget

        return {
            target,
            placement: target === buttonTarget ? 'left-start' : 'bottom-start',
        }
    }

    updateResolvedTagPickerTarget = (
        isTagPickerOpen = this.state.isTagPickerOpen,
        tagPickerAnchor = this.state.tagPickerAnchor,
    ) => {
        if (!isTagPickerOpen) {
            if (this.state.resolvedTagPickerTarget != null) {
                this.setState({ resolvedTagPickerTarget: null })
            }
            return
        }

        const nextTargetPlacement =
            this.resolveTagPickerTargetPlacement(tagPickerAnchor)

        if (
            this.state.resolvedTagPickerTarget !== nextTargetPlacement.target ||
            this.state.resolvedTagPickerPlacement !==
                nextTargetPlacement.placement
        ) {
            this.setState({
                resolvedTagPickerTarget: nextTargetPlacement.target,
                resolvedTagPickerPlacement: nextTargetPlacement.placement,
            })
        }
    }

    syncTagRowLayout = (params: {
        heightMeasurementKey: string | undefined
        pendingTagCount: number
        isBrowseResult: boolean
        isGrid: boolean
        onResultCardHeightMayChange?: (
            key: string,
            reason?: 'expanded' | 'collapsed' | 'tags',
        ) => void
    }): (() => void) | undefined => {
        this.updateResolvedTagPickerTarget()
        if (
            params.heightMeasurementKey == null ||
            params.pendingTagCount > 0 ||
            params.onResultCardHeightMayChange == null
        ) {
            return undefined
        }
        if (params.isBrowseResult && params.isGrid) {
            const key = params.heightMeasurementKey
            const notify = params.onResultCardHeightMayChange
            return this.observeStreamedTagLayout(() => notify(key, 'tags'))
        }
        params.onResultCardHeightMayChange(params.heightMeasurementKey)
        return undefined
    }

    prepareShrinkMeasurement = (measurementKey: string): boolean => {
        if (
            this.activeShrinkMeasurementKey === measurementKey &&
            !this.state.isShrinkMeasurementPending
        ) {
            return false
        }

        if (this.applyCachedShrinkMeasurement(measurementKey)) {
            return false
        }

        this.markShrinkMeasurementPending()
        return true
    }

    private applyCachedShrinkMeasurement(measurementKey?: string): boolean {
        const cachedMeasurement =
            measurementKey == null
                ? undefined
                : resultCardShrinkMeasurementCache.get(measurementKey)
        if (measurementKey == null || cachedMeasurement == null) {
            return false
        }
        this.activeShrinkMeasurementKey = measurementKey
        this.commitState({
            isShrinkMeasurementPending: false,
            isShrinkable: cachedMeasurement.isShrinkable,
            shrunkTextHeight: cachedMeasurement.shrunkTextHeight,
            naturalCardHeight: cachedMeasurement.naturalCardHeight ?? null,
            animatedCardHeight: null,
            isCardHeightAnimating: false,
        })
        return true
    }

    measureShrinkability = (params: {
        entityType: SearchResultEntity['type']
        hasMedia: boolean
        hasNestedMediaExpansion?: boolean
        measurementKey?: string
    }) => {
        if (this.applyCachedShrinkMeasurement(params.measurementKey)) {
            return
        }

        withUnclampedResultCardMeasurement(this.cardRef.current, () => {
            const textElement = this.textContentRef.current
            if (!textElement) {
                this.commitShrinkMeasurement(params.measurementKey, {
                    isShrinkable: false,
                    shrunkTextHeight: null,
                    naturalCardHeight: getNaturalCardHeight(
                        this.cardRef.current,
                    ),
                })
                return
            }

            const shrunkTextHeight = getResultCardTextClampHeight({
                textElement,
                hasMedia: params.hasMedia,
            })
            const contentElement = this.contentRef.current
            const contentHeight =
                contentElement != null
                    ? getElementContentHeight(contentElement)
                    : 0
            const textHeight = getElementContentHeight(textElement)
            const nestedFixedCollapsedOverflowHeight =
                contentElement != null
                    ? getNestedFixedCollapsedOverflowHeight(contentElement)
                    : 0
            const defaultCollapsedContentHeight =
                contentHeight -
                textHeight +
                RESULT_CARD_COLLAPSED_CONTENT_HEIGHT_PX
            const renderedContentHeight =
                contentHeight + nestedFixedCollapsedOverflowHeight
            const renderedContentShrinkable =
                renderedContentHeight - defaultCollapsedContentHeight >
                SHRINK_OVERFLOW_TOLERANCE_PX
            const isShrinkable =
                shrunkTextHeight != null ||
                renderedContentShrinkable ||
                params.hasNestedMediaExpansion === true

            this.commitShrinkMeasurement(params.measurementKey, {
                isShrinkable,
                shrunkTextHeight: isShrinkable
                    ? RESULT_CARD_COLLAPSED_CONTENT_HEIGHT_PX
                    : null,
                naturalCardHeight: isShrinkable
                    ? null
                    : getNaturalCardHeight(this.cardRef.current),
            })
        })
    }

    measureFixedShrinkability = (params: { collapsedHeight: number }) => {
        const cardElement = this.cardRef.current
        const naturalCardHeight = getNaturalCardHeight(cardElement)
        const isShrinkable =
            naturalCardHeight != null &&
            naturalCardHeight - params.collapsedHeight >
                SHRINK_OVERFLOW_TOLERANCE_PX

        if (
            this.state.isShrinkMeasurementPending &&
            cardElement != null &&
            this.currentInputs.entity.type !== 'annotation' &&
            !shouldReduceMotion()
        ) {
            const currentHeight = getRenderedElementHeight(cardElement)
            if (currentHeight > 0) {
                const targetHeight = isShrinkable
                    ? params.collapsedHeight
                    : (naturalCardHeight ??
                      getElementContentHeight(cardElement))

                if (
                    targetHeight > 0 &&
                    Math.abs(targetHeight - currentHeight) >
                        HEIGHT_SETTLE_ANIMATION_MIN_DELTA_PX
                ) {
                    this.clearCardHeightAnimationFrame()
                    this.commitState({
                        animatedCardHeight: currentHeight,
                        isCardHeightAnimating: true,
                    })
                    this.cancelCardHeightAnimationFrame =
                        schedulePostPaintShrinkMeasurement(() => {
                            this.cancelCardHeightAnimationFrame = null
                            this.commitShrinkMeasurement(undefined, {
                                isShrinkable,
                                shrunkTextHeight: null,
                                naturalCardHeight,
                            })
                            this.commitState({
                                animatedCardHeight: targetHeight,
                                isCardHeightAnimating: true,
                            })
                        })
                    return
                }
            }
        }

        this.commitShrinkMeasurement(undefined, {
            isShrinkable,
            shrunkTextHeight: null,
            naturalCardHeight,
        })
    }

    measureTextBodyShrinkability = (params: {
        hasNestedMediaExpansion?: boolean
        measurementKey?: string
    }) => {
        if (this.applyCachedShrinkMeasurement(params.measurementKey)) {
            return
        }

        if (params.hasNestedMediaExpansion === true) {
            this.commitShrinkMeasurement(params.measurementKey, {
                isShrinkable: true,
                shrunkTextHeight: null,
                naturalCardHeight: null,
            })
            return
        }

        withUnclampedResultCardMeasurement(this.cardRef.current, () => {
            const textBodyElement = this.textBodyRef.current
            const isTextBodyOverflowing =
                textBodyElement != null &&
                textBodyElement.scrollHeight - textBodyElement.clientHeight >
                    SHRINK_OVERFLOW_TOLERANCE_PX

            this.commitShrinkMeasurement(params.measurementKey, {
                isShrinkable: isTextBodyOverflowing,
                shrunkTextHeight: null,
                naturalCardHeight: isTextBodyOverflowing
                    ? null
                    : getNaturalCardHeight(this.cardRef.current),
            })
        })
    }

    measureAnnotationPreviewShrinkability = (params: {
        hasInlineReferences: boolean
        usesSplitPreview?: boolean
        collapsedHeight?: number
        measurementKey?: string
    }) => {
        if (this.applyCachedShrinkMeasurement(params.measurementKey)) {
            return
        }

        if (params.usesSplitPreview === true) {
            const textBodyElement = this.textBodyRef.current
            const previewPartElements =
                textBodyElement == null
                    ? []
                    : Array.from(
                          textBodyElement.querySelectorAll<HTMLElement>(
                              '[data-annotation-split-preview-part="true"]',
                          ),
                      )
            const isShrinkable = previewPartElements.some(
                (element) =>
                    element.scrollHeight - element.clientHeight >
                    SHRINK_OVERFLOW_TOLERANCE_PX,
            )

            this.commitShrinkMeasurement(params.measurementKey, {
                isShrinkable,
                shrunkTextHeight: null,
                naturalCardHeight: isShrinkable
                    ? null
                    : getNaturalCardHeight(this.cardRef.current),
            })
            return
        }

        if (!params.hasInlineReferences) {
            this.measureTextBodyShrinkability({
                measurementKey: params.measurementKey,
            })
            return
        }

        const collapsedHeight =
            params.collapsedHeight ?? ANNOTATION_REFERENCE_PREVIEW_HEIGHT_PX
        const cardElement = this.cardRef.current
        withUnclampedResultCardMeasurement(cardElement, () => {
            const naturalCardHeight = getNaturalCardHeight(cardElement)
            const measuredHeight =
                naturalCardHeight ??
                (cardElement == null ? 0 : cardElement.scrollHeight)
            const isShrinkable =
                measuredHeight - collapsedHeight > SHRINK_OVERFLOW_TOLERANCE_PX

            this.commitShrinkMeasurement(params.measurementKey, {
                isShrinkable,
                shrunkTextHeight: null,
                naturalCardHeight: isShrinkable ? null : naturalCardHeight,
            })
        })
    }

    applySynchronousShrinkMeasurement = (params: {
        isShrinkable: boolean
        measurementKey?: string
    }) => {
        this.commitShrinkMeasurement(params.measurementKey, {
            isShrinkable: params.isShrinkable,
            shrunkTextHeight: null,
            naturalCardHeight: null,
        })
    }

    private commitShrinkMeasurement = (
        measurementKey: string | undefined,
        result: ShrinkMeasurementResult,
    ) => {
        if (measurementKey != null) {
            setResultCardShrinkMeasurementCacheEntry(measurementKey, result)
            this.activeShrinkMeasurementKey = measurementKey
        }

        const nextNaturalCardHeight = result.naturalCardHeight ?? null
        if (
            !this.state.isShrinkMeasurementPending &&
            this.state.isShrinkable === result.isShrinkable &&
            this.state.shrunkTextHeight === result.shrunkTextHeight &&
            this.state.naturalCardHeight === nextNaturalCardHeight &&
            this.state.animatedCardHeight == null &&
            !this.state.isCardHeightAnimating
        ) {
            return
        }

        this.commitState({
            isShrinkMeasurementPending: false,
            isShrinkable: result.isShrinkable,
            shrunkTextHeight: result.shrunkTextHeight,
            naturalCardHeight: nextNaturalCardHeight,
            animatedCardHeight: null,
            isCardHeightAnimating: false,
        })
    }

    handleCardHeightTransitionEnd = (propertyName: string) => {
        if (propertyName !== 'height' || !this.state.isCardHeightAnimating) {
            return
        }

        this.clearCardHeightAnimationFrame()
        this.commitState({
            animatedCardHeight: null,
            isCardHeightAnimating: false,
        })
    }

    markShrinkMeasurementPending = () => {
        if (this.state.isShrinkMeasurementPending) {
            return
        }

        this.commitState({
            isShrinkMeasurementPending: true,
            shrunkTextHeight: null,
            naturalCardHeight: null,
            isShrinkable: false,
            animatedCardHeight: null,
            isCardHeightAnimating: false,
        })
    }

    settleNaturalCardHeight = (
        knownNaturalCardHeight: number | null = this.state.naturalCardHeight,
    ) => {
        if (
            this.state.isShrinkMeasurementPending ||
            this.state.isShrinkable ||
            this.state.isCardExpanded
        ) {
            return
        }

        const naturalCardHeight = getNaturalCardHeight(this.cardRef.current)
        if (naturalCardHeight == null) {
            return
        }

        if (
            knownNaturalCardHeight != null &&
            Math.abs(knownNaturalCardHeight - naturalCardHeight) <=
                HEIGHT_SETTLE_ANIMATION_MIN_DELTA_PX
        ) {
            return
        }

        this.commitState({ naturalCardHeight })
    }

    /** The shrink state that render shows: the precalculated one, else the measured one. */
    private isShownShrinkable = (): boolean =>
        this.currentInputs.precalculatedShrinkable ?? this.state.isShrinkable

    isCollapsedHeightBounded = (): boolean =>
        !this.state.isCardExpanded && this.isShownShrinkable()

    isCollapsedCardExpandable = (): boolean =>
        !this.state.isCardExpanded && this.isShownShrinkable()

    setHoveringTagId = (hoveringTagId: string | null) => {
        this.commitState({ hoveringTagId })
    }

    expandCard = () => {
        const cardElement = this.cardRef.current
        if (
            cardElement != null &&
            this.currentInputs.entity.type !== 'annotation'
        ) {
            saveResultCardScrollPosition(
                this.currentInputs.entity.id,
                cardElement,
            )
        }

        this.commitState({ isCardExpanded: true })
        this.collapseIfExpandControlsDisabled()
    }

    collapseCard = () => {
        this.commitState({ isCardExpanded: false })
        if (this.currentInputs.entity.type !== 'annotation') {
            this.scheduleCollapseScrollToCardTop()
        }
    }

    private scheduleCollapseScrollToCardTop = () => {
        this.clearCollapseScrollAnimationFrame()
        this.collapseScrollAnimationFrame = window.requestAnimationFrame(() => {
            this.collapseScrollAnimationFrame = null
            const cardElement = this.cardRef.current
            if (cardElement == null) {
                return
            }

            scrollElementToStoredOrFallbackTopOffset(
                this.currentInputs.entity.id,
                cardElement,
            )
        })
    }

    private consumeHandledClick = (event: MouseEvent<HTMLElement>) => {
        event.preventDefault()
        event.stopPropagation()
        event.nativeEvent.stopImmediatePropagation()
    }

    handleExpandControlKeyDown = (
        event: KeyboardEvent<HTMLElement>,
        params?: {
            canExpandCollapsedCard?: boolean
        },
    ) => {
        if (
            !(
                params?.canExpandCollapsedCard ??
                this.isCollapsedCardExpandable()
            )
        ) {
            return
        }

        if (event.key !== 'Enter' && event.key !== ' ') {
            return
        }

        event.preventDefault()
        event.stopPropagation()
        this.expandCard()
    }

    handleCollapseControlKeyDown = (event: KeyboardEvent<HTMLElement>) => {
        if (event.key !== 'Enter' && event.key !== ' ') {
            return
        }

        event.preventDefault()
        event.stopPropagation()
        this.collapseCard()
    }

    closeTagPicker = () => {
        this.armNextCardClickSuppression()
        this.commitState({
            isTagPickerOpen: false,
            resolvedTagPickerTarget: null,
            tagPickerSurfaceElement: null,
        })
    }

    closeActionMenu = () => {
        this.commitState({ isActionMenuOpen: false })
    }

    openTemplateEditor = () => {
        void lazyResultCardTemplateEditor.load().catch((error) => {
            this.reportInteractivePreloadError(
                error,
                'result-card:preload-template-editor',
            )
        })
        this.commitState({
            isActionMenuOpen: false,
            isTemplateEditorOpen: true,
        })
    }

    closeTemplateEditor = () => {
        this.commitState({ isTemplateEditorOpen: false })
    }

    /**
     * Mounts the action menu's root on the trigger's first hover or focus, in
     * the same task, so the trigger's press already finds it, as `LazyTooltip`
     * mounts its root.
     */
    armActionMenu = () => {
        if (lazyResultCardActionMenu.getLoaded() == null) {
            void lazyResultCardActionMenu.load().catch((error) => {
                this.reportInteractivePreloadError(
                    error,
                    'result-card:preload-action-menu',
                )
            })
        }
        if (this.state.isActionMenuArmed) {
            return
        }
        const runSync = this.currentInputs.flushSync
        if (runSync != null) {
            runSync(() => this.setState({ isActionMenuArmed: true }))
        } else {
            this.setState({ isActionMenuArmed: true })
        }
    }

    /**
     * The trigger sits in the card's collapse footer and the card frame, so
     * its press must not also collapse, expand or open the card.
     */
    handleActionMenuTriggerClick = (event: MouseEvent<HTMLElement>) => {
        event.stopPropagation()
        if (lazyResultCardActionMenu.getLoaded() == null) {
            this.armActionMenu()
            this.openActionMenu()
        }
    }

    /** The menu's `MenuTrigger` asked to open it. */
    openActionMenu = () => {
        this.commitState({
            isActionMenuOpen: true,
            isTemplateEditorOpen: false,
            actionMenuTriggerElement: this.actionMenuTriggerRef.current,
        })
    }

    setTagPickerSurfaceElement = (element: HTMLElement | null) => {
        if (this.state.tagPickerSurfaceElement === element) {
            return
        }

        this.setState({ tagPickerSurfaceElement: element })
    }

    private startTagPickerModuleLoad = () => {
        const target = this.currentInputs.usesTouchOverlays
            ? lazyContentEntityTagPickerOverlay
            : lazyTagPicker
        if (target.getLoaded() == null) {
            void target.load().catch((error) => {
                this.reportInteractivePreloadError(
                    error,
                    'result-card:preload-tag-picker',
                )
            })
        }
    }

    openTagPickerFromButton = (event?: MouseEvent) => {
        event?.stopPropagation()
        this.startTagPickerModuleLoad()
        const targetPlacement = this.resolveTagPickerTargetPlacement('button')
        this.commitState({
            tagPickerAnchor: 'button',
            resolvedTagPickerTarget: targetPlacement.target,
            resolvedTagPickerPlacement: targetPlacement.placement,
            isTagPickerOpen: true,
            isActionMenuOpen: false,
        })
    }

    openTagPickerFromFooter = (event?: MouseEvent) => {
        event?.stopPropagation()
        this.startTagPickerModuleLoad()
        const targetPlacement = this.resolveTagPickerTargetPlacement('footer')
        this.commitState({
            tagPickerAnchor: 'footer',
            resolvedTagPickerTarget: targetPlacement.target,
            resolvedTagPickerPlacement: targetPlacement.placement,
            isTagPickerOpen: true,
            isActionMenuOpen: false,
        })
    }

    closeMobileActionSheet = () => {
        this.commitState({
            isMobileActionSheetOpen: false,
            mobileSheetDragOffset: 0,
        })
        this.mobileSheetTouchStartY = null
    }

    openMobileActionSheet = () => {
        if (lazyResultCardMobileActionSheet.getLoaded() == null) {
            void lazyResultCardMobileActionSheet.load().catch((error) => {
                this.reportInteractivePreloadError(
                    error,
                    'result-card:preload-mobile-action-sheet',
                )
            })
        }
        this.commitState({
            mobileSheetDragOffset: 0,
            isMobileActionSheetOpen: true,
        })
    }

    requestImageNativeFullscreenFromTarget = (
        target: EventTarget | null,
    ): boolean => {
        const fullscreenDetails =
            getImageNativeFullscreenDetailsFromTarget(target)
        if (fullscreenDetails == null) {
            return false
        }

        if (
            !showImageInMobileNativeFullscreen({
                url: fullscreenDetails.url,
                altText: fullscreenDetails.altText,
            })
        ) {
            return false
        }

        this.closeMobileActionSheet()
        return true
    }

    requestImageNativeFullscreenFromCard = (): boolean => {
        const fullscreenTarget = this.cardRef.current?.querySelector(
            `[${IMAGE_NATIVE_FULLSCREEN_TARGET_ATTRIBUTE}]`,
        )

        return this.requestImageNativeFullscreenFromTarget(
            fullscreenTarget ?? null,
        )
    }

    /**
     * Sets the card link's URL when the pointer reaches it, before the browser
     * can open it (modified click, middle click, link context menu).
     */
    syncCardLinkUrl = (
        event: PointerEvent<HTMLAnchorElement>,
        getLinkUrl: () => string | null,
    ) => {
        const url = getLinkUrl()
        if (url) {
            event.currentTarget.href = url
            return
        }
        event.currentTarget.removeAttribute('href')
    }

    handleCardContextMenu = (event: MouseEvent<HTMLDivElement>) => {
        if (!this.requestImageNativeFullscreenFromTarget(event.target)) {
            return
        }

        event.preventDefault()
        event.stopPropagation()
        this.armNextCardClickSuppression(500)
    }

    handleCardLongPressPointerDown = (
        event: PointerEvent<HTMLDivElement>,
        params: { isEnabled: boolean },
    ) => {
        this.clearCardLongPressActionMenuTimeout()

        if (
            !params.isEnabled ||
            event.pointerType !== 'touch' ||
            event.button !== 0
        ) {
            return
        }

        const target = event.target as HTMLElement | null
        if (isResultCardInteractiveTarget(target)) {
            return
        }

        this.cardLongPressStartPoint = {
            x: event.clientX,
            y: event.clientY,
        }
        this.cardLongPressActionMenuTimeout = window.setTimeout(() => {
            this.cardLongPressActionMenuTimeout = null
            this.cardLongPressStartPoint = null
            this.armNextCardClickSuppression(500)
            requestMobileNativeVibration(CARD_LONG_PRESS_VIBRATION_PATTERN_MS)
            if (this.requestImageNativeFullscreenFromTarget(target)) {
                return
            }

            this.openMobileActionSheet()
        }, CARD_LONG_PRESS_ACTION_MENU_DELAY_MS)
    }

    handleCardLongPressPointerMove = (event: PointerEvent<HTMLDivElement>) => {
        if (this.cardLongPressStartPoint == null) {
            return
        }

        if (
            Math.abs(event.clientX - this.cardLongPressStartPoint.x) <=
                CARD_LONG_PRESS_CANCEL_DISTANCE_PX &&
            Math.abs(event.clientY - this.cardLongPressStartPoint.y) <=
                CARD_LONG_PRESS_CANCEL_DISTANCE_PX
        ) {
            return
        }

        this.clearCardLongPressActionMenuTimeout()
    }

    handleCardLongPressPointerEnd = () => {
        this.clearCardLongPressActionMenuTimeout()
    }

    openMobileTagPicker = () => {
        this.closeMobileActionSheet()
        this.startTagPickerModuleLoad()
        const targetPlacement = this.resolveTagPickerTargetPlacement('button')
        this.commitState({
            tagPickerAnchor: 'button',
            resolvedTagPickerTarget: targetPlacement.target,
            resolvedTagPickerPlacement: targetPlacement.placement,
            isTagPickerOpen: true,
        })
    }

    openResult = (params: { onClick: () => void }) => {
        this.closeMobileActionSheet()
        params.onClick()
    }

    openNotes = (params: {
        entityId: string
        showNotes?: ResultCardActions['showNotes']
        initialSidebarSection?: Parameters<
            NonNullable<ResultCardActions['showNotes']>
        >[2]
    }) => {
        this.closeMobileActionSheet()
        params.showNotes?.(
            params.entityId,
            undefined,
            params.initialSidebarSection,
        )
    }

    toggleSelection = (params: {
        entityId: string
        index?: number
        toggleSelection?: ResultCardActions['toggleSelection']
    }) => {
        this.closeMobileActionSheet()
        params.toggleSelection?.(params.entityId, {
            index: params.index,
        })
    }

    addToAiChat = async (params: {
        entityId: string
        addSearchResultToAi?: ResultCardActions['addSearchResultToAi']
    }) => {
        this.closeMobileActionSheet()
        const addToAiChat = params.addSearchResultToAi?.(params.entityId)
        await this.executeTask('addToAiChat', async () => {
            await addToAiChat
        })
        await addToAiChat
    }

    saveUnsavedResult = async (params: {
        entity: SearchResultEntity
        saveUnsavedResult?: ResultCardActions['saveUnsavedResult']
    }) => {
        this.closeMobileActionSheet()
        const saveResult = params.saveUnsavedResult?.(params.entity)
        await this.executeTask('saveUnsavedResult', async () => {
            await saveResult
        })
        await saveResult
    }

    shareResult = (params: {
        shareUrl: string
        shareTitle?: string
        errorHandling?: ExtUIContextType['bgModules']['errorHandling']
    }) => {
        this.closeMobileActionSheet()
        void this.executeTask('share', async () => {
            try {
                const { requestShareFlow } = await lazyMobileShareFlow.load()
                if (this.signal.aborted) {
                    return
                }
                const result = await requestShareFlow({
                    source: 'mobile-search-result-menu',
                    title: params.shareTitle,
                    url: params.shareUrl,
                })
                if (result.status === 'unsupported') {
                    if (!this.currentInputs.clipboardService) {
                        throw new Error('Clipboard service is not configured')
                    }
                    await copyTextToClipboard(
                        this.currentInputs.clipboardService,
                        params.shareUrl,
                    )
                    if (this.signal.aborted) {
                        return
                    }
                    toastManager.add({
                        title: 'Link copied to clipboard',
                        type: 'success',
                    })
                    return
                }
                if (result.status === 'error') {
                    throw new Error(
                        result.error ?? 'Failed to open share sheet',
                    )
                }
            } catch (error) {
                console.error('Failed to open share sheet', error)
                params.errorHandling?.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'result-card-share-failed',
                        errorClass: 'yellow',
                    },
                })
                if (!this.signal.aborted) {
                    toastManager.add({
                        title: 'Could not share link',
                        type: 'error',
                    })
                }
                throw error
            }
        })
    }

    handleMobileCopy = async (params: {
        onCopy?: () => Promise<boolean> | void
    }) => {
        this.closeMobileActionSheet()
        const copy = params.onCopy?.()
        await this.executeTask('mobileCopy', async () => {
            await copy
        })
        await copy
    }

    handleOpenTagPickerFromFooter = (
        event: MouseEvent | undefined,
        params?: {
            primeTagPickerContentEntityCache?: () => void
        },
    ) => {
        params?.primeTagPickerContentEntityCache?.()
        this.openTagPickerFromFooter(event)
    }

    handleOpenTagPickerFromButton = (
        event: MouseEvent | undefined,
        params?: {
            primeTagPickerContentEntityCache?: () => void
        },
    ) => {
        params?.primeTagPickerContentEntityCache?.()
        this.openTagPickerFromButton(event)
    }

    handleOpenMobileTagPicker = () => {
        this.primeTagPickerContentEntityCache()
        this.openMobileTagPicker()
    }

    triggerCopyFeedback = () => {
        this.setState({ hasCopyFeedback: true })
        this.clearCopyFeedbackTimeout()
        this.copyFeedbackTimeout = window.setTimeout(() => {
            this.setState({ hasCopyFeedback: false })
            this.copyFeedbackTimeout = null
        }, 3000)
    }

    handleCopy = async (
        event: MouseEvent | undefined,
        params: {
            useFormattedResult: boolean
            resultCardTransferData?: MemexResultCardTransferData
            onCopy?: () => Promise<boolean>
        },
    ) => {
        event?.stopPropagation()
        await this.executeTask('copy', async () => {
            this.setState({ hasCopyFeedback: false })
            try {
                let didCopy: boolean | undefined
                if (params.useFormattedResult) {
                    const clipboardText =
                        params.resultCardTransferData?.markdown.trim()
                    if (!clipboardText) return
                    if (!this.currentInputs.clipboardService) {
                        throw new Error('Clipboard service is not configured')
                    }
                    await this.currentInputs.clipboardService.copyText(
                        clipboardText,
                    )
                    didCopy = true
                } else {
                    didCopy = await params.onCopy?.()
                }

                if (didCopy && !this.signal.aborted) {
                    this.triggerCopyFeedback()
                    toastManager.add({
                        title: 'Copied to clipboard',
                        type: 'success',
                    })
                }
            } catch (error) {
                this.reportCopyError(error)
                throw error
            }
        })
    }

    private reportCopyError(error: unknown): void {
        this.currentInputs.errorHandling?.events.emitDetached({
            type: 'captureError',
            error,
            options: {
                context: 'result-card:copy',
                errorClass: 'yellow',
            },
        })
        if (!this.signal.aborted) {
            toastManager.add({
                title: 'Could not copy result',
                type: 'error',
            })
        }
    }

    measureCurrentShrinkability = (
        params: ResultCardShrinkMeasurementParams,
    ): void => {
        if (params.resolvedShrinkMode === 'fixed-card') {
            this.measureFixedShrinkability({
                collapsedHeight:
                    params.fixedCollapsedHeight ??
                    ANNOTATION_RESULT_CARD_COLLAPSED_CONTENT_HEIGHT_PX,
            })
            return
        }
        if (params.resolvedShrinkMode === 'text-body') {
            this.measureTextBodyShrinkability({
                hasNestedMediaExpansion: params.hasNestedMediaExpansion,
                measurementKey: params.shrinkMeasurementKey,
            })
            return
        }
        if (params.resolvedShrinkMode === 'annotation-preview') {
            if (params.hasAnnotationPreviewShrinkMetadata) {
                return
            }
            this.measureAnnotationPreviewShrinkability({
                hasInlineReferences: params.hasAnnotationReferencePreview,
                usesSplitPreview: params.hasAnnotationHighlightNotePreview,
                collapsedHeight: ANNOTATION_REFERENCE_PREVIEW_HEIGHT_PX,
                measurementKey: params.shrinkMeasurementKey,
            })
            return
        }
        this.measureShrinkability({
            entityType: this.currentInputs.entity.type,
            hasMedia: params.hasMedia,
            hasNestedMediaExpansion: params.hasNestedMediaExpansion,
            measurementKey: params.shrinkMeasurementKey,
        })
    }

    handleShrinkMeasurementPending = (
        params: ResultCardShrinkMeasurementParams,
    ): void => {
        if (params.hasAnnotationPreviewShrinkMetadata) {
            return
        }
        if (params.fixedCollapsedHeight != null) {
            this.measureFixedShrinkability({
                collapsedHeight: params.fixedCollapsedHeight,
            })
            return
        }
        if (params.resolvedShrinkMode === 'annotation-preview') {
            this.prepareShrinkMeasurement(params.shrinkMeasurementKey)
            return
        }
        this.markShrinkMeasurementPending()
    }

    private loadMissingQuoteTweetContent = async (
        context: ResultCardCopyActionContext,
    ): Promise<Record<string, ContentEntity>> => {
        const { contentEntitiesById, bgModules } = context
        const missingQuotedContent = getMissingQuotedContentReference({
            entity: this.currentInputs.entity,
            contentEntitiesById,
        })
        if (
            missingQuotedContent == null ||
            bgModules?.search?.getNonPrivateContentEntitiesByIds == null
        ) {
            return contentEntitiesById
        }
        const search = bgModules.search
        return this.loadMissingQuotedContentForTransfer({
            missingQuotedContent,
            contentEntitiesById,
            addContentEntitiesToCache: context.addContentEntitiesToCache,
            createLoad: () =>
                search
                    .getNonPrivateContentEntitiesByIds({
                        ids: [missingQuotedContent.id],
                    })
                    .then((entities) =>
                        Object.fromEntries(
                            buildLoadedContentEntityCacheEntries(entities),
                        ),
                    ),
        })
    }

    handleCopyAction = async (
        event: MouseEvent | undefined,
        context: ResultCardCopyActionContext,
    ): Promise<void> => {
        event?.stopPropagation()
        const { entity } = this.currentInputs
        const { bgModules, getCopyText, onCopy } = context
        const includeNotes =
            event?.shiftKey === true && entity.type !== 'annotation'
        const currentResultTemplateSettings =
            context.globalLogic?.plugins.settings?.state.settings
                ?.resultTemplates?.config.templates ??
            context.resultTemplateSettings
        const currentResultTemplateSetting =
            context.resultTemplateContentType != null
                ? getResultTemplateSetting(
                      currentResultTemplateSettings,
                      context.resultTemplateContentType,
                  )
                : null
        const shouldUseCurrentResultTemplate =
            context.isObsidianHostedSurface ||
            (currentResultTemplateSetting?.mode === 'custom' &&
                currentResultTemplateSetting.template.trim().length > 0)
        let transferData: MemexResultCardTransferData | undefined
        try {
            if (shouldUseCurrentResultTemplate) {
                const transferModule = await lazyResultCardTransfer.load()
                if (this.signal.aborted) {
                    return
                }
                const [payloadContentEntitiesById, hydratedEntities] =
                    await Promise.all([
                        this.loadMissingQuoteTweetContent(context),
                        transferModule.hydrateResultCardEntitiesForCopy({
                            entities: [entity],
                            resultTemplateSettings:
                                currentResultTemplateSettings,
                            loadEntities: async ({ contentIds, fields }) => {
                                if (
                                    bgModules?.pageInteractions
                                        .getContentEntities == null
                                ) {
                                    return []
                                }
                                return this.loadContentEntitiesForCopy({
                                    bgModules,
                                    contentIds,
                                    fields,
                                    addContentEntitiesToCache:
                                        context.addContentEntitiesToCache,
                                })
                            },
                        }),
                    ])
                if (this.signal.aborted) {
                    return
                }
                const hydratedEntity = hydratedEntities[0] ?? entity
                transferData =
                    transferModule.buildObsidianResultCardTransferData(
                        {
                            entity: hydratedEntity,
                            userId: context.currentUserId,
                            tagEntitiesById: context.tagEntitiesById,
                            contentEntitiesById: {
                                ...payloadContentEntitiesById,
                                [hydratedEntity.id]: hydratedEntity,
                            },
                            referencesByContentEntityId:
                                context.referencesByContentEntityId,
                            resultTemplateSettings:
                                currentResultTemplateSettings,
                        },
                        context.services?.runtimeConfig,
                    )
            }
            if (includeNotes) {
                let baseClipboardText: string | null
                if (shouldUseCurrentResultTemplate) {
                    baseClipboardText = transferData?.markdown ?? null
                } else if (getCopyText != null) {
                    baseClipboardText = await getCopyText()
                } else {
                    const transferModule = await lazyResultCardTransfer.load()
                    if (this.signal.aborted) {
                        return
                    }
                    transferData =
                        transferModule.buildObsidianResultCardTransferData(
                            {
                                entity,
                                userId: context.currentUserId,
                                tagEntitiesById: context.tagEntitiesById,
                                contentEntitiesById:
                                    context.contentEntitiesById,
                                referencesByContentEntityId:
                                    context.referencesByContentEntityId,
                                resultTemplateSettings:
                                    currentResultTemplateSettings,
                            },
                            context.services?.runtimeConfig,
                        )
                    baseClipboardText = transferData.plainText
                }
                if (!baseClipboardText?.trim()) {
                    return
                }
                const notesClipboardText =
                    await buildResultCardNotesClipboardText({
                        entity,
                        context,
                        currentResultTemplateSettings,
                        signal: this.signal,
                        loadNotesForCopy: this.loadNotesForCopy,
                    })
                if (this.signal.aborted) return
                const clipboardText = notesClipboardText
                    ? `${baseClipboardText.trim()}\n\n## Notes\n\n${notesClipboardText}`
                    : baseClipboardText.trim()
                const baseTransferData =
                    transferData ??
                    (
                        await lazyResultCardTransfer.load()
                    ).buildObsidianResultCardTransferData(
                        {
                            entity,
                            userId: context.currentUserId,
                            tagEntitiesById: context.tagEntitiesById,
                            contentEntitiesById: context.contentEntitiesById,
                            referencesByContentEntityId:
                                context.referencesByContentEntityId,
                            resultTemplateSettings:
                                currentResultTemplateSettings,
                        },
                        context.services?.runtimeConfig,
                    )
                await this.handleCopy(undefined, {
                    useFormattedResult: true,
                    resultCardTransferData: {
                        ...baseTransferData,
                        markdown: clipboardText,
                    },
                    onCopy,
                })
                return
            }
            await this.handleCopy(undefined, {
                useFormattedResult: shouldUseCurrentResultTemplate,
                resultCardTransferData: transferData,
                onCopy,
            })
        } catch (error) {
            this.reportCopyError(error)
        }
    }

    saveResultTemplate = async (
        settingsLogic: ResultCardSettingsLogic | undefined,
        templates: ResultTemplateSettings,
    ): Promise<void> => {
        if (settingsLogic == null) {
            throw new Error('Result template settings are unavailable')
        }
        await settingsLogic.updateSettingConfig(
            SETTINGS_CONFIG.resultTemplates.id,
            {
                templates: normalizeResultTemplateSettings(templates),
            },
        )
    }

    openYoutubeTranscript = (
        event: MouseEvent | PointerEvent | undefined,
        params: {
            videoId: string | null
            shareUrl: string | null
            emitEvent: ExtUIContextType['events']['emitDetached'] | undefined
            events: ExtUIContextType['events'] | undefined
        },
    ): void => {
        event?.stopPropagation()
        this.closeMobileActionSheet()
        if (params.videoId == null) {
            return
        }
        const { entity } = this.currentInputs
        const transcriptRouteEvent = {
            type: 'dashboardRouteRequested',
            route: 'transcript',
            transcriptContent: {
                type: 'youtube-transcript',
                videoId: params.videoId,
                sourceUrl:
                    params.shareUrl ??
                    `https://www.youtube.com/watch?v=${encodeURIComponent(params.videoId)}`,
                title:
                    'title' in entity && typeof entity.title === 'string'
                        ? entity.title
                        : undefined,
            },
        } as const
        if (params.emitEvent) {
            params.emitEvent(transcriptRouteEvent)
            return
        }
        params.events?.emitDetached(transcriptRouteEvent)
    }

    openExternallyFromMobileSheet = (
        event: MouseEvent,
        shareUrl: string | null,
    ): void => {
        event.stopPropagation()
        if (!shareUrl) {
            return
        }
        this.closeMobileActionSheet()
        openUrlViaNativeOptions(shareUrl)
    }

    openPrimaryFromMobileSheet = (
        event: MouseEvent,
        params: {
            primaryMobileMemexOpenUrl: string
            /** Opened in a phone's web browser, which has no Memex tools on the page itself. */
            webOpenUrl: string
            shareUrl: string | null
            youtubeMobileOpenUrl: string | null
            annotationMobileMemexSavedUrl: string | null | undefined
            annotationMobileMemexSelectorId: string | undefined
        },
    ): void => {
        event.stopPropagation()
        this.closeMobileActionSheet()
        if (
            openUrlInMobileAppWebView(params.primaryMobileMemexOpenUrl, {
                savedUrl:
                    params.annotationMobileMemexSavedUrl ??
                    params.youtubeMobileOpenUrl ??
                    (params.primaryMobileMemexOpenUrl === params.shareUrl
                        ? params.shareUrl
                        : undefined),
                selectorId: params.annotationMobileMemexSelectorId,
            })
        ) {
            return
        }
        openUrlInNewBrowserTab(params.webOpenUrl)
    }

    runSelectAction = (event?: { shiftKey?: boolean }): void => {
        const { resultActions, index, selectionActionContentId, entity } =
            this.currentInputs
        if (event?.shiftKey === true && resultActions?.selectRange != null) {
            resultActions.selectRange(index ?? 0)
            return
        }
        this.toggleSelection({
            entityId: selectionActionContentId ?? entity.id,
            index,
            toggleSelection: resultActions?.toggleSelection,
        })
    }

    handleSelectShortcutPointerDown = (
        event: PointerEvent<HTMLButtonElement>,
    ): void => {
        if (event.button !== 0) {
            return
        }
        event.preventDefault()
        event.stopPropagation()
        this.setSelectPointerDownHandled(true)
        this.runSelectAction(event)
    }

    handleSelectShortcutClick = (
        event: MouseEvent<HTMLButtonElement>,
    ): void => {
        event.stopPropagation()
        if (this.selectPointerDownHandledRef.current) {
            this.setSelectPointerDownHandled(false)
            return
        }
        this.runSelectAction(event)
    }

    handleHoverSelectKeyDown = (event: globalThis.KeyboardEvent): void => {
        if (
            event.key.toLowerCase() !== 'b' ||
            event.metaKey ||
            event.ctrlKey ||
            event.altKey ||
            event.repeat ||
            isKeyboardEventFromEditableTarget(event)
        ) {
            return
        }
        this.setKeyboardHoverSelectKeyPressed(true)
        if (this.currentInputs.isSelected) {
            this.runKeyboardHoverSelectAction()
        }
    }

    handleHoverSelectKeyUp = (event: globalThis.KeyboardEvent): void => {
        if (event.key.toLowerCase() === 'b') {
            this.resetKeyboardHoverSelectShortcut()
        }
    }

    runKeyboardHoverSelectAction = (): void => {
        if (
            this.currentInputs.effectiveDisableActions ||
            this.currentInputs.resultActions?.toggleSelection == null ||
            this.didRunKeyboardHoverSelectActionRef.current
        ) {
            return
        }
        this.setDidRunKeyboardHoverSelectAction(true)
        this.runSelectAction()
    }

    handleResultCardMouseEnter = (): void => {
        this.setResultCardHovered(true)
        if (!this.isKeyboardHoverSelectKeyPressedRef.current) {
            return
        }
        this.runKeyboardHoverSelectAction()
    }

    runSaveAction = (params: {
        shouldUseUnsavedActionMenu: boolean
        canSaveForeignAnnotation: boolean
        isForeignAnnotationSaved: boolean
        canonicalResultContentId: string
    }): void => {
        const { entity, resultActions } = this.currentInputs
        if (params.shouldUseUnsavedActionMenu) {
            this.saveUnsavedResult({
                entity,
                saveUnsavedResult: resultActions?.saveUnsavedResult,
            })
            return
        }
        if (
            !params.canSaveForeignAnnotation ||
            params.isForeignAnnotationSaved
        ) {
            return
        }
        void resultActions?.saveAnnotationToLibrary?.(
            params.canonicalResultContentId,
        )
    }

    handleNotesShortcutPointerDown = (
        event: PointerEvent<HTMLButtonElement>,
        notesReferenceCacheKey: string,
    ): void => {
        if (event.button !== 0) {
            return
        }
        event.stopPropagation()
        this.setNotesPointerDownHandled(true)
        this.openNotes({
            entityId: notesReferenceCacheKey,
            showNotes: this.currentInputs.resultActions?.showNotes,
        })
    }

    handleNotesShortcutClick = (
        event: MouseEvent<HTMLButtonElement>,
        notesReferenceCacheKey: string,
    ): void => {
        event.stopPropagation()
        if (this.notesPointerDownHandledRef.current) {
            this.setNotesPointerDownHandled(false)
            return
        }
        this.openNotes({
            entityId: notesReferenceCacheKey,
            showNotes: this.currentInputs.resultActions?.showNotes,
        })
    }

    handleTagMenuClick = (event: MouseEvent<HTMLElement>): void => {
        const target =
            event.currentTarget instanceof HTMLButtonElement
                ? event.currentTarget
                : undefined
        if (target != null) {
            this.setTagButtonElement(target)
        }
        event.stopPropagation()
        this.closeActionMenu()
        this.runTagAction(target)
    }

    runTagAction = (target?: HTMLButtonElement): void => {
        const trigger = target ?? this.actionMenuTriggerRef.current
        if (trigger instanceof HTMLButtonElement) {
            this.setTagButtonElement(trigger)
        }
        this.primeTagPickerContentEntityCache()
        this.openTagPickerFromButton()
    }

    private primeTagPickerContentEntityCache(): void {
        const { entity, rawContentEntitiesById, addContentEntitiesToCache } =
            this.currentInputs
        const { loadedContentEntitiesById } = this.state
        const cachedEntity =
            resolveEntityFromCache(loadedContentEntitiesById, entity.id) ??
            (rawContentEntitiesById &&
                resolveEntityFromCache(rawContentEntitiesById, entity.id))
        const canonicalId =
            getCanonicalContentEntityId(cachedEntity ?? entity) ?? entity.id
        if (
            loadedContentEntitiesById[canonicalId] != null ||
            rawContentEntitiesById?.[canonicalId] != null
        ) {
            return
        }
        addContentEntitiesToCache?.([cachedEntity ?? entity])
    }

    handleCardFrameClickCapture = <E extends MouseEvent<HTMLDivElement>>(
        event: E,
        params: {
            selectOnlyInteractions: boolean
            isSelectionViewActive: boolean
            onClick: ((event: E) => void) | undefined
            canExpandCollapsedCard: boolean
        },
    ): void => {
        if (isResultCardLinkTarget(event.target)) {
            if (
                !params.isSelectionViewActive &&
                isBrowserModifiedClick(event)
            ) {
                // The browser opens the card link in a new tab or window.
                event.stopPropagation()
                return
            }
            event.preventDefault()
        }
        if (params.selectOnlyInteractions) {
            event.preventDefault()
            event.stopPropagation()
            params.onClick?.(event)
            return
        }
        this.handleCardClickCapture(event, this.currentInputs.entity.type, {
            canExpandCollapsedCard: params.canExpandCollapsedCard,
        })
    }

    handleMobileSheetBackdropPress = (
        event: MouseEvent<HTMLDivElement> | PointerEvent<HTMLDivElement>,
    ) => {
        if (event.target !== event.currentTarget) {
            return
        }

        event.preventDefault()
        event.stopPropagation()

        if (
            Date.now() - this.mobileActionSheetOpenedAt <
            MOBILE_ACTION_SHEET_DISMISS_ARM_DELAY_MS
        ) {
            return
        }

        this.armUnderlyingClickSuppression()
        this.closeMobileActionSheet()
    }

    handleMobileSheetBackdropPointerDown = (
        event: PointerEvent<HTMLDivElement>,
    ) => {
        if (event.target !== event.currentTarget) {
            return
        }

        event.preventDefault()
        event.stopPropagation()
    }

    handleMobileSheetTouchStart = (event: TouchEvent<HTMLDivElement>) => {
        this.mobileSheetTouchStartY = event.touches[0]?.clientY ?? null
    }

    handleMobileSheetTouchMove = (event: TouchEvent<HTMLDivElement>) => {
        const currentY = event.touches[0]?.clientY
        if (this.mobileSheetTouchStartY == null || currentY == null) {
            return
        }

        this.setState({
            mobileSheetDragOffset: Math.max(
                0,
                currentY - this.mobileSheetTouchStartY,
            ),
        })
    }

    handleMobileSheetTouchEnd = () => {
        if (this.state.mobileSheetDragOffset > 90) {
            this.closeMobileActionSheet()
            return
        }

        this.setState({ mobileSheetDragOffset: 0 })
        this.mobileSheetTouchStartY = null
    }

    handleDragStart = (
        event: DragEvent<HTMLDivElement>,
        params: {
            disableActions?: boolean
            entity: SearchResultEntity
            isObsidianHostedSurface: boolean
            transferInput: {
                userId: string | undefined
                tagEntitiesById: Record<string, TagEntity>
                contentEntitiesById: Record<string, ContentEntity>
                referencesByContentEntityId: ExtUIContextType['globalState']['referencesByContentEntityId']
                resultTemplateSettings: ResultTemplateSettings
            }
        },
    ) => {
        if (params.disableActions || this.state.isTagPickerOpen) {
            return
        }

        if (isResultCardDragExcludedTarget(event.target)) {
            event.preventDefault()
            return
        }

        populateResultCardDragTransfer({
            event,
            entity: params.entity,
            isObsidianHostedSurface: params.isObsidianHostedSurface,
            runtimeConfig: this.currentInputs.runtimeConfig,
            transferInput: params.transferInput,
            onPreloadError: (error) => {
                this.reportInteractivePreloadError(
                    error,
                    'result-card:preload-transfer',
                )
            },
        })
    }

    private handleNativeCardDragGate = (event: Event) => {
        const cardElement = this.cardRef.current
        if (cardElement == null) {
            return
        }

        this.trackSelectableContentGesture(event)

        const canDrag = cardElement.dataset.resultCardCanDrag === 'true'
        const isDragHandle = isResultCardDragHandleTarget(event.target)
        if (
            !canDrag ||
            (!isDragHandle && isResultCardDragExcludedTarget(event.target))
        ) {
            cardElement.draggable = false
            return
        }

        this.enableCardDragForGesture(cardElement)
    }

    handleCardPointerDownCapture = (
        event: MouseEvent<HTMLDivElement> | PointerEvent<HTMLDivElement>,
        params: { canDrag: boolean },
    ) => {
        this.preloadInteractiveModules()
        const cardElement = event.currentTarget
        this.trackSelectableContentGesture(event.nativeEvent)
        if (!params.canDrag) {
            cardElement.draggable = false
            return
        }

        const isDragHandle = isResultCardDragHandleTarget(event.target)
        if (
            !isDragHandle &&
            isResultCardInteractiveTarget(event.target as HTMLElement | null)
        ) {
            cardElement.draggable = false
            return
        }

        if (!isDragHandle && isResultCardDragExcludedTarget(event.target)) {
            cardElement.draggable = false
            return
        }

        this.enableCardDragForGesture(cardElement)
    }

    private enableCardDragForGesture(cardElement: HTMLDivElement): void {
        this.restoreCardDraggable?.()
        cardElement.draggable = true
        const restoreDraggable = () => {
            cardElement.draggable = false
            this.restoreCardDraggable = null
            window.removeEventListener('mouseup', restoreDraggable)
            window.removeEventListener('pointerup', restoreDraggable)
            window.removeEventListener('pointercancel', restoreDraggable)
            window.removeEventListener('dragend', restoreDraggable)
        }

        this.restoreCardDraggable = restoreDraggable
        window.addEventListener('mouseup', restoreDraggable)
        window.addEventListener('pointerup', restoreDraggable)
        window.addEventListener('pointercancel', restoreDraggable)
        window.addEventListener('dragend', restoreDraggable)
    }

    private trackSelectableContentGesture = (event: Event) => {
        if (
            isResultCardDragHandleTarget(event.target) ||
            !isResultCardDragExcludedTarget(event.target)
        ) {
            return
        }

        const startPoint = getEventClientPoint(event)
        if (startPoint == null) {
            return
        }

        this.pendingSelectableContentGestureCleanup?.()
        const cardElement = this.cardRef.current
        if (cardElement != null) {
            cardElement.dataset.resultCardSelectableContentGesture = 'true'
        }

        let didMoveEnoughToSelect = false
        const handleMove = (moveEvent: Event) => {
            const currentPoint = getEventClientPoint(moveEvent)
            if (currentPoint == null) {
                return
            }

            if (
                Math.abs(currentPoint.x - startPoint.x) > 3 ||
                Math.abs(currentPoint.y - startPoint.y) > 3
            ) {
                didMoveEnoughToSelect = true
            }
        }
        const handleEnd = () => {
            cleanup()
            if (didMoveEnoughToSelect) {
                this.armNextCardClickSuppression(500)
            }
        }
        const cleanup = () => {
            window.removeEventListener('mousemove', handleMove, true)
            window.removeEventListener('pointermove', handleMove, true)
            window.removeEventListener('mouseup', handleEnd, true)
            window.removeEventListener('pointerup', handleEnd, true)
            window.removeEventListener('pointercancel', cleanup, true)
            if (cardElement != null) {
                delete cardElement.dataset.resultCardSelectableContentGesture
            }
            this.pendingSelectableContentGestureCleanup = null
        }

        this.pendingSelectableContentGestureCleanup = cleanup
        window.addEventListener('mousemove', handleMove, true)
        window.addEventListener('pointermove', handleMove, true)
        window.addEventListener('mouseup', handleEnd, true)
        window.addEventListener('pointerup', handleEnd, true)
        window.addEventListener('pointercancel', cleanup, true)
    }

    handleCardClick = <E extends MouseEvent<HTMLDivElement>>(
        event: E,
        params: {
            disableActions?: boolean
            disableClickToExpand?: boolean
            isSelectionViewActive?: boolean
            shouldShowDashboardActionSheet: boolean
            entityId: string
            index?: number
            onClick: (e?: E) => void
            onToggleSelection?: ResultCardActions['toggleSelection']
            onSelectRange?: ResultCardActions['selectRange']
            canExpandCollapsedCard?: boolean
        },
    ) => {
        const shouldExpandCollapsedCard =
            params.canExpandCollapsedCard ?? this.isCollapsedCardExpandable()

        if (this.suppressNextCardClick) {
            this.suppressNextCardClick = false
            this.clearSuppressNextCardClickTimeout()
            event.stopPropagation()
            return
        }

        const target = event.target as HTMLElement | null

        if (
            params.shouldShowDashboardActionSheet &&
            !params.disableActions &&
            isResultCardMobileActionTarget(target)
        ) {
            event.stopPropagation()
            this.openMobileActionSheet()
            return
        }
        if (isResultCardInteractiveTarget(target)) {
            event.stopPropagation()
            return
        }
        if (this.state.isTagPickerOpen) {
            event.stopPropagation()
            return
        }
        if (shouldExpandCollapsedCard && !params.disableClickToExpand) {
            this.consumeHandledClick(event)
            this.expandCard()
            return
        }
        if (params.shouldShowDashboardActionSheet && !params.disableActions) {
            event.stopPropagation()
            this.openMobileActionSheet()
            return
        }
        if (!params.disableActions && event.shiftKey) {
            event.stopPropagation()
            event.preventDefault()
            params.onSelectRange?.(params.index ?? 0)
            return
        }
        if (params.isSelectionViewActive) {
            params.onClick(event)
            return
        }
        if (!params.disableActions && (event.metaKey || event.ctrlKey)) {
            event.stopPropagation()
            params.onToggleSelection?.(params.entityId, {
                index: params.index,
            })
            return
        }
        params.onClick(event)
    }

    handleCardDoubleClick = <E extends MouseEvent<HTMLDivElement>>(
        event: E,
        onDoubleClick?: (e?: E) => void,
    ) => {
        const target = event.target as HTMLElement | null
        if (target?.closest('[data-result-card-tag-pill="true"]')) {
            return
        }
        if (isResultCardInteractiveTarget(target)) {
            event.stopPropagation()
            return
        }
        onDoubleClick?.(event)
    }

    handleCardClickCapture = (
        event: MouseEvent<HTMLDivElement>,
        entityType: SearchResultEntity['type'],
        params?: { canExpandCollapsedCard?: boolean },
    ) => {
        if (this.suppressNextCardClick) {
            this.suppressNextCardClick = false
            this.clearSuppressNextCardClickTimeout()
            this.consumeHandledClick(event)
            return
        }

        const shouldExpandCollapsedCard =
            params?.canExpandCollapsedCard ?? this.isCollapsedCardExpandable()
        const target = event.target as HTMLElement | null
        if (this.state.isTagPickerOpen) {
            if (
                target != null &&
                this.state.tagPickerSurfaceElement?.contains(target)
            ) {
                return
            }
            if (
                target?.closest(
                    '[data-memex-overlay="true"], [data-overlay-id]',
                ) == null
            ) {
                event.stopPropagation()
            }
            return
        }
        if (entityType !== 'annotation' || !shouldExpandCollapsedCard) {
            return
        }
        if (target?.closest('[data-result-card-tag-pill="true"]')) {
            return
        }
        if (isResultCardMobileActionTarget(target)) {
            return
        }
        if (isResultCardInteractiveTarget(target)) {
            return
        }

        this.consumeHandledClick(event)
        this.expandCard()
    }

    handleTextClick = (
        event: MouseEvent<HTMLDivElement>,
        params?: {
            canExpandCollapsedCard?: boolean
        },
    ) => {
        if (
            !(
                params?.canExpandCollapsedCard ??
                this.isCollapsedCardExpandable()
            )
        ) {
            return
        }

        const target = event.target as HTMLElement | null
        if (
            isResultCardMobileActionTarget(target) ||
            isResultCardInteractiveTarget(target)
        ) {
            return
        }

        this.consumeHandledClick(event)
        this.expandCard()
    }

    handleCollapseControlClick = (event: MouseEvent<HTMLElement>) => {
        this.consumeHandledClick(event)
        this.collapseCard()
    }

    handleNotesActionClick = (
        event: MouseEvent | PointerEvent,
        params: {
            entityId: string
            showNotes?: ResultCardActions['showNotes']
        },
    ) => {
        event.stopPropagation()
        this.openNotes(params)
    }

    handleSelectActionClick = (
        event: MouseEvent,
        params: {
            entityId: string
            index?: number
            toggleSelection?: ResultCardActions['toggleSelection']
        },
    ) => {
        event.stopPropagation()
        params.toggleSelection?.(params.entityId, {
            index: params.index,
        })
        if (event.currentTarget instanceof HTMLElement) {
            event.currentTarget.blur()
        }
    }

    handleEditActionClick = (
        event: MouseEvent,
        params: { onEdit?: () => void },
    ) => {
        event.stopPropagation()
        params.onEdit?.()
    }

    handleDeleteActionClick = (
        event: MouseEvent,
        params: { onDelete?: () => void },
    ) => {
        event.stopPropagation()
        params.onDelete?.()
    }

    handleShrunkFooterClick = (
        event: MouseEvent<HTMLElement>,
        params?: {
            canExpandCollapsedCard?: boolean
        },
    ) => {
        if (
            !(
                params?.canExpandCollapsedCard ??
                this.isCollapsedCardExpandable()
            )
        ) {
            return
        }

        this.consumeHandledClick(event)
        this.expandCard()
    }

    handleTagMouseEnter = (tagId: string, disableActions?: boolean) => {
        if (!disableActions) {
            this.setHoveringTagId(tagId)
        }
    }

    handleTagMouseLeave = () => {
        this.setHoveringTagId(null)
    }

    handleTagFilterClick = (
        tagId: string,
        event: MouseEvent,
        params: {
            disableActions?: boolean
            onAddTagFilterAndOpenSidebar?: ResultCardActions['addTagFilterAndOpenSidebar']
        },
    ) => {
        event.stopPropagation()
        if (params.disableActions) {
            return
        }
        params.onAddTagFilterAndOpenSidebar?.(tagId)
    }

    handleTagRemoveClick = (
        tagId: string,
        event: MouseEvent,
        params: {
            contentId: string
            disableActions?: boolean
            onRemoveTag?: ResultCardActions['removeTag']
        },
    ) => {
        event.stopPropagation()
        if (params.disableActions) {
            return
        }
        params.onRemoveTag?.(params.contentId, tagId)
    }
}
