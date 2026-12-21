import { Effect } from 'effect'
import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import type {
    DrawingSelectorEntity,
    ImageSelectorEntity,
    TextChunkSelectorEntity,
    TextSelectorEntity,
} from '@app/common/features/page-interactions/types'
import type {
    Highlighter,
    HighlightElement,
} from '@/features/annotations/highlighter'
import type {
    PageSelector,
    Selector,
    TextPositionSelector,
    TextQuoteSelector,
} from '@/features/annotations/types/api'
import type { PDFPageView } from '@/features/annotations/types/pdfjs'
import { mapUserTextSelectorContentIdDeterministic } from '@app/common/features/page-interactions/id-policy'
import type { UIServicesDeps } from '@/services/content-script/types'
import { getCurrentViewerAnnotationIntegration } from '@/utils/viewer-annotation-integration'
import {
    getHighlightRadius,
    getMovedDrawingSelector,
    isDOMRange,
} from './geometry'
import type { AnnotationHighlightingServiceInterface } from './types'
import { renderDrawingPath, type DrawingMoveHandler } from './drawing-path'
import {
    getDrawingSelectorDescriptors,
    getImageSelectorDescriptors,
} from './selector-descriptors'
import {
    HighlightUserBubbles,
    type LoadHighlightUserBubbles,
} from './highlight-user-bubbles'
export type { LoadHighlightUserBubbles } from './highlight-user-bubbles'

const DRAWING_TOUCH_LONG_PRESS_MS = 450
const DRAWING_DRAG_MOVE_THRESHOLD_PX = 8

type ViewportPoint = {
    x: number
    y: number
}

export class AnnotationRenderer {
    private readonly userBubbles: HighlightUserBubbles

    constructor(
        private readonly deps: Pick<UIServicesDeps, 'document'> & {
            logger: LoggerServiceInterface
        },
        private readonly highlighter: Highlighter,
        private readonly styleHighlights: AnnotationHighlightingServiceInterface['styleHighlights'],
        private readonly bindHighlightClickHandlers: (
            highlights: HighlightElement[],
            onPostClick?: () => void,
        ) => void,
        loadUserBubbles?: LoadHighlightUserBubbles,
    ) {
        this.userBubbles = new HighlightUserBubbles(loadUserBubbles)
    }

    unmountBubbleList(bubbleList: HTMLElement) {
        this.userBubbles.unmountBubbleList(bubbleList)
    }

    private isMemexViewerDocument(): boolean {
        return (
            (this.deps.document.body?.dataset.memexViewerDocumentType?.length ??
                0) > 0
        )
    }

    private resolveViewerAnnotationIntegration() {
        return getCurrentViewerAnnotationIntegration()
    }

    renderHighlights(
        selectors: Parameters<
            AnnotationHighlightingServiceInterface['renderHighlights']
        >[0],
    ): Effect.Effect<Map<string, HighlightElement[]>, unknown> {
        return Effect.gen({ self: this }, function* () {
            const renderedHighlights = new Map<string, HighlightElement[]>()
            const viewerIntegration = this.resolveViewerAnnotationIntegration()
            const renderViewerSelector = viewerIntegration?.renderSelector
            for (const selector of selectors) {
                if (selector.isCurrent?.() === false) continue
                if (selector.existingHighlights) {
                    yield* this.userBubbles.bind(
                        selector.existingHighlights,
                        selector.hoverUsers,
                        selector.hoverContext,
                        selector.isCurrent,
                    )
                    continue
                }
                const viewerRenderResult = renderViewerSelector
                    ? yield* Effect.tryPromise({
                          try: () =>
                              Promise.resolve(
                                  renderViewerSelector({ selector }),
                              ),
                          catch: (error) => error,
                      })
                    : undefined
                if (viewerRenderResult?.status === 'rendered') {
                    yield* this.userBubbles.bind(
                        viewerRenderResult.highlights,
                        selector.hoverUsers,
                        selector.hoverContext,
                    )
                    renderedHighlights.set(
                        selector.id,
                        viewerRenderResult.highlights,
                    )
                    continue
                }
                if (viewerRenderResult?.status === 'pending') {
                    continue
                }

                if (
                    selector.selector_type === 'text_selector' ||
                    selector.selector_type === 'text_chunk'
                ) {
                    const highlights = yield* this.renderOneHighlight(
                        selector as
                            | TextSelectorEntity
                            | TextChunkSelectorEntity,
                        selector.colorValue,
                        {
                            onPostClick: selector.onPostClick,
                            isCurrent: selector.isCurrent,
                        },
                    )
                    if (highlights) {
                        yield* this.userBubbles.bind(
                            highlights,
                            selector.hoverUsers,
                            selector.hoverContext,
                            selector.isCurrent,
                        )
                        renderedHighlights.set(selector.id, highlights)
                    }
                } else if (selector.selector_type === 'image') {
                    const highlights = yield* Effect.tryPromise({
                        try: () =>
                            this.renderOneImageHighlight(
                                selector as ImageSelectorEntity,
                                selector.colorValue,
                                { onPostClick: selector.onPostClick },
                            ),
                        catch: (error) => error,
                    })
                    if (highlights) {
                        yield* this.userBubbles.bind(
                            highlights,
                            selector.hoverUsers,
                            selector.hoverContext,
                        )
                        renderedHighlights.set(selector.id, highlights)
                    }
                } else if (selector.selector_type === 'drawing') {
                    const highlights = yield* Effect.tryPromise({
                        try: () =>
                            this.renderOneDrawingHighlight(
                                selector as DrawingSelectorEntity,
                                selector.colorValue,
                                {
                                    onPostClick: selector.onPostClick,
                                    onDrawingDragStart:
                                        selector.onDrawingDragStart,
                                    onDrawingMove: selector.onDrawingMove,
                                },
                            ),
                        catch: (error) => error,
                    })
                    if (highlights) {
                        yield* this.userBubbles.bind(
                            highlights,
                            selector.hoverUsers,
                            selector.hoverContext,
                        )
                        renderedHighlights.set(selector.id, highlights)
                    }
                }
            }

            return renderedHighlights
        })
    }

    private async renderOneDrawingHighlight(
        selector: DrawingSelectorEntity,
        colorValue: string,
        options: {
            onPostClick?: () => void
            onDrawingDragStart?: (selector: DrawingSelectorEntity) => void
            onDrawingMove?: DrawingMoveHandler
        } = {},
    ): Promise<HighlightElement[] | null> {
        const descriptors = getDrawingSelectorDescriptors(selector)
        if (!descriptors) {
            return null
        }

        const pageSelector = descriptors.find(
            (descriptor): descriptor is PageSelector =>
                descriptor.type === 'PageSelector',
        )
        if (!pageSelector) {
            return null
        }

        const root = this.deps.document.body
        const viewerIntegration = this.resolveViewerAnnotationIntegration()
        if (!viewerIntegration) {
            return null
        }
        const anchoringRoot =
            viewerIntegration.resolveRoot?.({ defaultRoot: root }) ?? root

        try {
            const anchor = await viewerIntegration.anchor({
                root: anchoringRoot,
                selectors: descriptors,
            })
            if (isDOMRange(anchor, anchoringRoot.ownerDocument)) {
                return null
            }
            const pageView = await viewerIntegration.resolvePdfPageView?.({
                pageIndex: pageSelector.index,
            })
            if (!pageView) {
                return null
            }
            const highlights = renderDrawingPath({
                document: this.deps.document,
                pageView,
                selector,
                colorValue,
                onDrawingMove: options.onDrawingMove,
                onDrawingDragStart: options.onDrawingDragStart,
                onPostClick: options.onPostClick,
                bindDrawingDragHandlers: (dragParams) =>
                    this.bindDrawingDragHandlers(dragParams),
            })
            if (!highlights) {
                return null
            }
            this.styleHighlights(highlights, selector.id, colorValue)
            this.bindHighlightClickHandlers(highlights, options.onPostClick)
            return highlights
        } catch (error) {
            this.deps.logger.error('Failed to anchor drawing selector', {
                selectorId: selector.id,
                error,
            })
            return null
        }
    }

    private async renderOneImageHighlight(
        selector: ImageSelectorEntity,
        colorValue: string,
        options: {
            onPostClick?: () => void
        } = {},
    ): Promise<HighlightElement[] | null> {
        const descriptors = getImageSelectorDescriptors(selector)
        if (!descriptors) {
            return null
        }

        const root = this.deps.document.body
        const viewerIntegration = this.resolveViewerAnnotationIntegration()
        if (!viewerIntegration) {
            return null
        }
        const anchoringRoot =
            viewerIntegration.resolveRoot?.({ defaultRoot: root }) ?? root

        try {
            const anchor = await viewerIntegration.anchor({
                root: anchoringRoot,
                selectors: descriptors,
            })
            if (isDOMRange(anchor, anchoringRoot.ownerDocument)) {
                return null
            }
            const highlights = this.highlighter.highlightShape(anchor, {
                useShapeBoundsAsBorderBox: true,
            })
            highlights.forEach((highlight) => {
                highlight.classList.add('memex-image-highlight')
                highlight.style.borderRadius = getHighlightRadius()
            })
            this.styleHighlights(highlights, selector.id, colorValue)
            this.bindHighlightClickHandlers(highlights, options.onPostClick)
            return highlights
        } catch (error) {
            this.deps.logger.error('Failed to anchor image selector', {
                selectorId: selector.id,
                error,
            })
            return null
        }
    }

    renderOneHighlight(
        selector: TextSelectorEntity | TextChunkSelectorEntity,
        colorValue: string,
        options: {
            descriptors?: Selector[]
            fallbackRange?: Range
            isCurrent?: () => boolean
            onPostClick?: () => void
        } = {},
    ): Effect.Effect<HighlightElement[] | null> {
        return Effect.gen({ self: this }, function* () {
            const root = this.deps.document.body
            const viewerIntegration = this.resolveViewerAnnotationIntegration()
            const anchoringRoot =
                viewerIntegration?.resolveRoot?.({ defaultRoot: root }) ?? root

            let descriptors = options.descriptors
            if (!descriptors) {
                const prefix = 'prefix' in selector ? selector.prefix || '' : ''
                const suffix = 'suffix' in selector ? selector.suffix || '' : ''
                const start = 'start' in selector ? selector.start : undefined
                const end = 'end' in selector ? selector.end : undefined
                const pageNumber =
                    'page_number' in selector ? selector.page_number : undefined

                descriptors = [
                    {
                        type: 'TextQuoteSelector',
                        exact: selector.quote,
                        prefix,
                        suffix,
                    },
                ]
                if (start !== undefined && end !== undefined) {
                    descriptors.push({
                        type: 'TextPositionSelector',
                        start,
                        end,
                    })
                }
                if (
                    viewerIntegration?.viewerKey === 'pdf' &&
                    pageNumber != null &&
                    Number.isInteger(pageNumber) &&
                    pageNumber > 0
                ) {
                    descriptors.push({
                        type: 'PageSelector',
                        index: pageNumber - 1,
                        label: `${pageNumber}`,
                    })
                }
            }

            if (this.isMemexViewerDocument() && !viewerIntegration) {
                return null
            }

            const targetDescriptors = descriptors
            const range = viewerIntegration
                ? yield* Effect.tryPromise({
                      try: () =>
                          viewerIntegration.anchor({
                              root: anchoringRoot,
                              selectors: targetDescriptors,
                          }),
                      catch: (error) => error,
                  })
                : yield* Effect.tryPromise({
                      try: () =>
                          import('@/features/annotations/anchoring/html'),
                      catch: (error) => error,
                  }).pipe(
                      Effect.flatMap((htmlAnchoring) =>
                          Effect.tryPromise({
                              try: () =>
                                  htmlAnchoring.anchor(
                                      anchoringRoot,
                                      targetDescriptors,
                                  ),
                              catch: (error) => error,
                          }),
                      ),
                  )
            if (
                options.isCurrent?.() === false ||
                !isDOMRange(range, anchoringRoot.ownerDocument)
            ) {
                return null
            }
            return yield* Effect.try({
                try: () => {
                    const highlights = this.highlighter.highlightRange(range)
                    this.styleHighlights(highlights, selector.id, colorValue)
                    this.bindHighlightClickHandlers(
                        highlights,
                        options.onPostClick,
                    )
                    return highlights
                },
                catch: (error) => error,
            })
        }).pipe(
            Effect.catch((error) =>
                Effect.sync(() => {
                    this.deps.logger.error('Failed to anchor selector', {
                        selectorId: selector.id,
                        error,
                    })
                    if (!options.fallbackRange) {
                        return null
                    }
                    const highlights = this.highlighter.highlightRange(
                        options.fallbackRange,
                    )
                    this.styleHighlights(highlights, selector.id, colorValue)
                    this.bindHighlightClickHandlers(
                        highlights,
                        options.onPostClick,
                    )
                    return highlights
                }),
            ),
        )
    }

    private bindDrawingDragHandlers(params: {
        highlightEl: HighlightElement
        pageView: PDFPageView
        selector: DrawingSelectorEntity
        onDrawingMove?: DrawingMoveHandler
        onDrawingDragStart?: (selector: DrawingSelectorEntity) => void
        onPostClick?: () => void
    }) {
        if (
            !params.onDrawingMove ||
            params.highlightEl.hasAttribute('data-drawing-drag-bound')
        ) {
            return
        }

        let currentSelector = params.selector
        let longPressTimer: ReturnType<typeof setTimeout> | null = null
        let dragState: {
            active: boolean
            canceled: boolean
            moved: boolean
            maxLeft: number
            maxTop: number
            pointerId: number
            startClientX: number
            startClientY: number
            startLeft: number
            startTop: number
            didNotifyDragStart: boolean
        } | null = null

        const clearLongPressTimer = () => {
            if (longPressTimer) {
                clearTimeout(longPressTimer)
                longPressTimer = null
            }
        }
        const readPixelValue = (value: string) => {
            const parsed = Number.parseFloat(value)
            return Number.isFinite(parsed) ? parsed : 0
        }
        const clamp = (value: number, min: number, max: number) =>
            Math.min(Math.max(value, min), max)
        const activateDrag = () => {
            if (!dragState || dragState.canceled) {
                return
            }
            dragState.active = true
            params.highlightEl.style.cursor = 'grabbing'
        }
        const releasePointerCapture = (pointerId: number) => {
            if (params.highlightEl.hasPointerCapture?.(pointerId)) {
                params.highlightEl.releasePointerCapture(pointerId)
            }
        }

        const onPointerDown = (event: PointerEvent) => {
            if (event.pointerType === 'mouse' && event.button !== 0) {
                return
            }

            const pageRect = params.pageView.div.getBoundingClientRect()
            const highlightRect = params.highlightEl.getBoundingClientRect()
            const startLeft = readPixelValue(params.highlightEl.style.left)
            const startTop = readPixelValue(params.highlightEl.style.top)

            dragState = {
                active: event.pointerType !== 'touch',
                canceled: false,
                moved: false,
                maxLeft: Math.max(0, pageRect.width - highlightRect.width),
                maxTop: Math.max(0, pageRect.height - highlightRect.height),
                pointerId: event.pointerId,
                startClientX: event.clientX,
                startClientY: event.clientY,
                startLeft,
                startTop,
                didNotifyDragStart: false,
            }

            params.highlightEl.setPointerCapture?.(event.pointerId)
            event.stopPropagation()

            if (event.pointerType === 'touch') {
                longPressTimer = setTimeout(
                    activateDrag,
                    DRAWING_TOUCH_LONG_PRESS_MS,
                )
            } else {
                activateDrag()
            }
        }

        const onPointerMove = (event: PointerEvent) => {
            if (!dragState || dragState.pointerId !== event.pointerId) {
                return
            }

            const deltaX = event.clientX - dragState.startClientX
            const deltaY = event.clientY - dragState.startClientY
            const distance = Math.hypot(deltaX, deltaY)

            if (!dragState.active) {
                if (distance > DRAWING_DRAG_MOVE_THRESHOLD_PX) {
                    dragState.canceled = true
                    clearLongPressTimer()
                    releasePointerCapture(event.pointerId)
                }
                return
            }

            if (distance > 0) {
                dragState.moved = true
                if (!dragState.didNotifyDragStart) {
                    dragState.didNotifyDragStart = true
                    params.onDrawingDragStart?.(currentSelector)
                }
            }
            event.preventDefault()
            event.stopPropagation()

            params.highlightEl.style.left = `${clamp(
                dragState.startLeft + deltaX,
                0,
                dragState.maxLeft,
            )}px`
            params.highlightEl.style.top = `${clamp(
                dragState.startTop + deltaY,
                0,
                dragState.maxTop,
            )}px`
        }

        const onPointerEnd = async (event: PointerEvent) => {
            if (!dragState || dragState.pointerId !== event.pointerId) {
                return
            }

            const completedDragState = dragState
            dragState = null
            clearLongPressTimer()
            releasePointerCapture(event.pointerId)
            params.highlightEl.style.cursor = 'grab'

            if (!completedDragState.active || !completedDragState.moved) {
                return
            }

            event.preventDefault()
            event.stopPropagation()
            if (event.type === 'pointercancel') {
                params.highlightEl.style.left = `${completedDragState.startLeft}px`
                params.highlightEl.style.top = `${completedDragState.startTop}px`
                return
            }
            params.highlightEl.dataset.memexSuppressNextClick = 'true'

            const actualDeltaX =
                readPixelValue(params.highlightEl.style.left) -
                completedDragState.startLeft
            const actualDeltaY =
                readPixelValue(params.highlightEl.style.top) -
                completedDragState.startTop

            if (Math.abs(actualDeltaX) < 0.5 && Math.abs(actualDeltaY) < 0.5) {
                return
            }

            try {
                const [basePdfX, basePdfY] =
                    params.pageView.viewport.convertToPdfPoint(0, 0)
                const [movedPdfX, movedPdfY] =
                    params.pageView.viewport.convertToPdfPoint(
                        actualDeltaX,
                        actualDeltaY,
                    )
                const updatedSelector = getMovedDrawingSelector({
                    selector: currentSelector,
                    deltaPdfX: movedPdfX - basePdfX,
                    deltaPdfY: movedPdfY - basePdfY,
                })
                await params.onDrawingMove?.(updatedSelector)
                currentSelector = updatedSelector
                params.onPostClick?.()
            } catch (error) {
                this.deps.logger.error('Failed to move drawing selector', {
                    selectorId: currentSelector.id,
                    error,
                })
                params.highlightEl.style.left = `${completedDragState.startLeft}px`
                params.highlightEl.style.top = `${completedDragState.startTop}px`
            }
        }

        params.highlightEl.style.cursor = 'grab'
        params.highlightEl.style.touchAction = 'none'
        params.highlightEl.style.userSelect = 'none'
        params.highlightEl.addEventListener('pointerdown', onPointerDown)
        params.highlightEl.addEventListener('pointermove', onPointerMove)
        params.highlightEl.addEventListener('pointerup', onPointerEnd)
        params.highlightEl.addEventListener('pointercancel', onPointerEnd)
        params.highlightEl.setAttribute('data-drawing-drag-bound', 'true')
    }

    async createHighlightSelector(
        selection: Selection | Range,
        contentId: string,
        externalId: string,
        userId: string,
        color: number = 1,
    ): Promise<TextSelectorEntity | null> {
        let range: Range | null = null
        if (selection instanceof Selection) {
            if (
                !selection ||
                selection.rangeCount === 0 ||
                selection.isCollapsed
            ) {
                return null
            }
            range = selection.getRangeAt(0)
        } else {
            range = selection
        }

        if (!range || range.collapsed) {
            return null
        }

        const root = this.deps.document.body
        const viewerIntegration = this.resolveViewerAnnotationIntegration()
        const anchoringRoot =
            viewerIntegration?.resolveRoot?.({ defaultRoot: root }) ?? root
        if (this.isMemexViewerDocument() && !viewerIntegration) {
            return null
        }

        const descriptors = viewerIntegration
            ? await viewerIntegration.describe({ root: anchoringRoot, range })
            : (await import('@/features/annotations/anchoring/html')).describe(
                  anchoringRoot,
                  range,
              )

        const quoteSelector = descriptors.find(
            (d) => d.type === 'TextQuoteSelector',
        ) as TextQuoteSelector | undefined
        const positionSelector = descriptors.find(
            (d) => d.type === 'TextPositionSelector',
        ) as TextPositionSelector | undefined
        const pageSelector = descriptors.find(
            (d) => d.type === 'PageSelector',
        ) as PageSelector | undefined

        if (!quoteSelector) {
            return null
        }

        const selectorId = await mapUserTextSelectorContentIdDeterministic({
            externalId,
            quote: quoteSelector.exact,
            prefix: quoteSelector.prefix,
            suffix: quoteSelector.suffix,
            pageNumber:
                pageSelector?.index != null
                    ? pageSelector.index + 1
                    : undefined,
            start: positionSelector?.start,
            end: positionSelector?.end,
        })

        const selector: TextSelectorEntity & { unsaved: true } = {
            id: selectorId,
            target_id: contentId,
            type: 'selector',
            selector_type: 'text_selector',
            external_id: externalId,
            quote: quoteSelector.exact,
            prefix: quoteSelector.prefix,
            suffix: quoteSelector.suffix,
            start: positionSelector?.start ?? undefined,
            end: positionSelector?.end ?? undefined,
            page_number:
                pageSelector?.index != null
                    ? pageSelector.index + 1
                    : undefined,
            color: color ?? 1,
            created_at: Date.now(),
            updated_at: Date.now(),
            unsaved: true,
        }

        return selector
    }
}
