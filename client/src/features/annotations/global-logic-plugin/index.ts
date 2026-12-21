import { Effect } from 'effect'
import { getAnnotationMentionUsersForSelector } from './highlight-mention-users'
import { PageHighlights } from './page-highlights'
import {
    resolveEntityFromCache,
    isSelectorOnCurrentPage,
    findAnnotationsBySelectorId,
} from './selector-context'
import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import type { HighlightElement } from '@/features/annotations/highlighter'
import type { JSONContent } from '@tiptap/core'
import type {
    AnnotationEntity,
    ContentEntity,
    ContentEntityReference,
    ContentReferences,
    DrawingSelectorEntity,
    PageEntity,
    PdfContentEntity,
    RedditContentEntity,
    SelectorEntity,
    TextChunkSelectorEntity,
    TextSelectorEntity,
} from '@app/common/features/page-interactions/types'
import type { PublicUserProfile } from '@app/common/features/users/cloud-functions/types'
import {
    getContentEntityUrl,
    getSelectorEntitiesFromContentEntities,
} from '@app/common/features/page-interactions/utils'
import { LogicPlugin } from '@app/common/features/core/logic/logic-plugin'
import type { ExtUIEvent } from '@/ui-scripts/types'
import { sleep } from '@/utils/sleep'
import { isMemexPage } from '@/utils/memex-url-utils'
import {
    type UserDoc,
    type UserSettings,
} from '@app/common/features/users/types'
import {
    resolveHighlightColorValue,
    resolveSelectorHighlightColorValue,
} from '@/features/annotation-colors/highlight-colors'
import { hasPdfGeometrySelector } from '@/utils/pdf-geometry-selectors'
import type {
    AnnotationBrowserServiceInterface,
    AnnotationHighlightingServiceInterface,
} from '@/features/annotations/services/types'
import type { PageInteractionsBackgroundRemoteInterface } from '@/features/page-interactions/background/types'
import type { WebExtensionServiceInterface } from '@/features/web-extension-api/types'
import type { ErrorHandlingBackgroundRemoteInterface } from '@/features/error-handling/background/types'
import { MEMEX_EXTENSION_COMMANDS } from '@app/common/features/web-extension-api/command-bridge-protocol'
import type { ImageUrlRuntimeConfig } from '@app/common/services/runtime-config'
import type { ClientBuildFlags } from '@/services/shared/types'

export interface HighlightAnchoringGlobalLogicPluginState {
    renderedHighlights: Map<string, HighlightElement[]>
    showOnlyMyNotes?: boolean
}

type RenderHighlightsOptions = {
    allowTextChunkSelectors?: boolean
    reconcilePage?: boolean
}

// Live pages such as X render their content after the document is ready, so
// the first anchoring pass can run before the highlighted text exists.
const UNANCHORED_HIGHLIGHT_RETRY_WINDOW_MS = 15_000
const UNANCHORED_HIGHLIGHT_FAST_RETRY_PHASE_MS = 7_000
const UNANCHORED_HIGHLIGHT_FAST_RETRY_INTERVAL_MS = 200
const UNANCHORED_HIGHLIGHT_SLOW_RETRY_INTERVAL_MS = 1_000
const DOM_RENDERED_SELECTOR_TYPES = new Set<SelectorEntity['selector_type']>([
    'text_selector',
    'image',
    'drawing',
])

export interface HighlightAnchoringGlobalState {
    currentContentEntity?: ContentEntity['id']
    contentEntities: Record<string, ContentEntity>
    referencesByContentEntityId: Record<
        string,
        { contentEntityIds: ContentEntityReference[] }
    >
    publicUserProfilesById: Record<string, PublicUserProfile>
    user: UserDoc | null
    settings: { settings?: UserSettings }
}

type HighlightAnchoringPageInteractions = Pick<
    PageInteractionsBackgroundRemoteInterface,
    'updateSelector' | 'openPageAndScrollToSelector' | 'getContentEntities'
>

type HighlightAnchoringRenderableSelector = Parameters<
    AnnotationHighlightingServiceInterface['renderHighlights']
>[0][number]

type WithoutHoverContext<Selector> = Selector extends unknown
    ? Omit<Selector, 'hoverContext'>
    : never

type HighlightAnchoringAnnotations = Omit<
    AnnotationHighlightingServiceInterface,
    'findHighlightsByContentId' | 'renderHighlights'
> & {
    findHighlightsByContentId(
        selectorId: string,
        searchRoot?: ParentNode,
    ): HighlightElement[]
    renderHighlights(
        selectors: Array<
            WithoutHoverContext<HighlightAnchoringRenderableSelector>
        >,
    ): Effect.Effect<Map<string, HighlightElement[]>, unknown>
}

type HighlightAnchoringIncomingEvent = Extract<
    ExtUIEvent,
    {
        type:
            | 'highlightColorSettingChange'
            | 'rerenderHighlights'
            | 'annotationVisibilityModeChanged'
            | 'scrollToHighlight'
            | 'removeHighlight'
            | 'clearRenderedHighlights'
    }
>

type HighlightAnchoringOutgoingEvent = Extract<
    ExtUIEvent,
    | { type: 'highlightClicked' }
    | { type: 'drawingSelectorDragStarted' }
    | { type: 'showError' }
>

export interface HighlightAnchoringGlobalLogicPluginDependencies {
    services: { logger: LoggerServiceInterface }
    getGlobalState(): Readonly<HighlightAnchoringGlobalState>
    annotations: HighlightAnchoringAnnotations
    browser: AnnotationBrowserServiceInterface
    pageInteractions: HighlightAnchoringPageInteractions
    webExtension: Pick<
        WebExtensionServiceInterface,
        'isCommandBridgeReady' | 'sendCommandBridgeMessage'
    >
    errorHandling: Pick<ErrorHandlingBackgroundRemoteInterface, 'events'>
    runtimeConfig: ImageUrlRuntimeConfig
    buildFlags: ClientBuildFlags
    events: {
        listen(
            listener: (event: HighlightAnchoringIncomingEvent) => void,
        ): () => void
        emitDetached(event: HighlightAnchoringOutgoingEvent): void
    }
    updateContentEntity(entity: ContentEntity): void
    deleteAnnotation(id: AnnotationEntity['id']): Promise<void>
    isExtensionContextInvalid(): boolean
}

export class HighlightAnchoringGlobalLogicPlugin extends LogicPlugin<
    HighlightAnchoringGlobalLogicPluginDependencies,
    HighlightAnchoringGlobalLogicPluginState
> {
    private readonly pageHighlights = new PageHighlights()
    private unanchoredHighlightRetryGeneration = 0
    private stopUnanchoredHighlightRetries: (() => void) | null = null

    private get globalState(): Readonly<HighlightAnchoringGlobalState> {
        return this.dependencies.getGlobalState()
    }

    private shouldSkipMemexPageAnchoring(): boolean {
        const { browser } = this.dependencies
        const pageUrl = browser.getPageUrl()
        return (
            pageUrl != null &&
            isMemexPage(pageUrl) &&
            !browser.hasViewerIntegration()
        )
    }

    applyViewerBridgeSnapshot(
        update: Partial<HighlightAnchoringGlobalLogicPluginState>,
    ): void {
        this.setState(update)
    }

    constructor(
        private readonly dependencies: HighlightAnchoringGlobalLogicPluginDependencies,
    ) {
        super({
            deps: dependencies,
            initialState: {
                renderedHighlights: new Map(),
                showOnlyMyNotes: false,
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        this.listen(this.dependencies.events, (e) => {
            if (e.type === 'highlightColorSettingChange') {
                this.refreshHighlightColors()
            } else if (
                e.type === 'rerenderHighlights' ||
                e.type === 'annotationVisibilityModeChanged'
            ) {
                if (e.type === 'annotationVisibilityModeChanged') {
                    this.setState({ showOnlyMyNotes: e.showOnlyMyNotes })
                }
                void this.rerenderHighlightsForCurrentState().catch(
                    this.reportRenderFailure,
                )
            } else if (e.type === 'scrollToHighlight') {
                this.anchorAndScrollToSelector(e.contentId)
            } else if (e.type === 'removeHighlight') {
                this.removeHighlight(e.contentId)
            } else if (e.type === 'clearRenderedHighlights') {
                this.clearRenderedHighlights()
            }
        })
    }

    protected async onCleanup(): Promise<void> {
        this.clearRenderedHighlights()
    }

    setRenderedHighlights(
        renderedHighlights: HighlightAnchoringGlobalLogicPluginState['renderedHighlights'],
    ): void {
        for (const [id, nodes] of renderedHighlights) {
            if (this.state.renderedHighlights.get(id) !== nodes) {
                this.pageHighlights.remove(id)
            }
        }
        this.setState({ renderedHighlights: new Map(renderedHighlights) })
    }

    clearRenderedHighlights() {
        this.pageHighlights.clear()
        this.cancelUnanchoredHighlightRetries()
        const { renderedHighlights } = this.state
        if (renderedHighlights.size > 0) {
            const { annotations } = this.dependencies
            for (const highlights of renderedHighlights.values()) {
                if (highlights.length > 0) {
                    annotations.removeHighlights(highlights)
                }
            }
        }

        this.setState({ renderedHighlights: new Map() })
    }

    private getRenderableSelectorsForCurrentViewer(
        selectors: SelectorEntity[],
    ): SelectorEntity[] {
        if (!this.dependencies.browser.hasViewerIntegration()) {
            return selectors
        }

        const currentContentEntityId = this.globalState.currentContentEntity
        const currentPageSelectors = currentContentEntityId
            ? selectors.filter((selector) =>
                  isSelectorOnCurrentPage({
                      cache: this.globalState.contentEntities,
                      currentContentEntityId,
                      selector,
                  }),
              )
            : selectors
        return [...currentPageSelectors].sort(
            (a, b) =>
                Number(hasPdfGeometrySelector(b)) -
                Number(hasPdfGeometrySelector(a)),
        )
    }

    private getAutoRenderableSelectorsForCurrentViewer(
        selectors: SelectorEntity[],
    ): SelectorEntity[] {
        return this.getAutoRenderableSelectors(
            this.getRenderableSelectorsForCurrentViewer(selectors),
        )
    }

    private getAutoRenderableSelectors(
        selectors: SelectorEntity[],
    ): SelectorEntity[] {
        return selectors.filter(
            (selector) => selector.selector_type !== 'text_chunk',
        )
    }

    private getVisibleSelectorsForCurrentMode(
        selectors: SelectorEntity[],
    ): SelectorEntity[] {
        if (!this.state.showOnlyMyNotes) {
            return selectors
        }

        return selectors.filter((selector) =>
            this.isSelectorLinkedToCurrentUser(selector),
        )
    }

    private getVisibleAutoRenderableSelectorsForCurrentState(): SelectorEntity[] {
        const selectorEntities = getSelectorEntitiesFromContentEntities(
            this.globalState.contentEntities,
        )
        const renderableSelectors =
            this.getAutoRenderableSelectorsForCurrentViewer(
                Object.values(selectorEntities),
            )
        return this.getVisibleSelectorsForCurrentMode(renderableSelectors)
    }

    private reportRenderFailure = (error: unknown): void => {
        if (this.signal.aborted) return
        this.dependencies.errorHandling.events.emitDetached({
            type: 'captureError',
            error,
            options: {
                context: 'annotations:render-highlights',
                errorClass: 'yellow',
            },
        })
        this.dependencies.events.emitDetached({
            type: 'showError',
            errorCategory: 'yellow',
            message: 'Failed to display highlights.',
        })
    }

    private rerenderHighlightsForCurrentStateEffect(): Effect.Effect<
        void,
        unknown
    > {
        return Effect.gen({ self: this }, function* () {
            const visibleSelectors =
                this.getVisibleAutoRenderableSelectorsForCurrentState()

            const reconcilePage = this.isOrdinaryExtensionPage()
            if (reconcilePage) {
                this.cancelUnanchoredHighlightRetries()
            } else {
                this.clearRenderedHighlights()
            }
            const retryGeneration = this.unanchoredHighlightRetryGeneration
            const { signal } = this
            yield* this.renderHighlightsEffect(visibleSelectors, {
                reconcilePage,
            })
            if (signal.aborted) return
            this.retryUnanchoredHighlightsWhileDomChanges(retryGeneration)
        })
    }

    rerenderHighlightsForCurrentState(): Promise<void> {
        return Effect.runPromise(this.rerenderHighlightsForCurrentStateEffect())
    }

    private isOrdinaryExtensionPage(): boolean {
        return (
            !this.dependencies.buildFlags.isWebApp &&
            !this.dependencies.browser.hasViewerIntegration()
        )
    }

    private cancelUnanchoredHighlightRetries(): void {
        this.unanchoredHighlightRetryGeneration += 1
        this.stopUnanchoredHighlightRetries?.()
        this.stopUnanchoredHighlightRetries = null
    }

    private getUnanchoredSelectorsForCurrentState(): SelectorEntity[] {
        return this.getVisibleAutoRenderableSelectorsForCurrentState().filter(
            (selector) =>
                DOM_RENDERED_SELECTOR_TYPES.has(selector.selector_type) &&
                !(
                    this.state.renderedHighlights.get(selector.id) ??
                    this.dependencies.annotations.findHighlightsByContentId(
                        selector.id,
                    )
                ).some((highlight) =>
                    this.dependencies.browser.isHighlightVisiblyAnchored(
                        highlight,
                    ),
                ),
        )
    }

    /**
     * Re-anchors highlights that the initial pass could not place, for pages
     * whose content renders after the document is ready. Attempts only run
     * after DOM mutations and stop once every highlight is anchored, the
     * retry window ends, or highlights are cleared.
     */
    private retryUnanchoredHighlightsWhileDomChanges(
        retryGeneration: number,
    ): void {
        const { browser } = this.dependencies
        if (
            retryGeneration !== this.unanchoredHighlightRetryGeneration ||
            !browser.canObservePageChanges() ||
            browser.hasViewerIntegration() ||
            this.shouldSkipMemexPageAnchoring() ||
            this.getUnanchoredSelectorsForCurrentState().length === 0
        ) {
            return
        }

        this.stopUnanchoredHighlightRetries?.()

        const startedAt = Date.now()
        let domChangedSinceLastAttempt = true
        let retryTimeout: ReturnType<typeof setTimeout> | null = null
        const observer = browser.createPageMutationObserver(() => {
            domChangedSinceLastAttempt = true
        })
        const stop = () => {
            observer.disconnect()
            if (retryTimeout != null) {
                clearTimeout(retryTimeout)
                retryTimeout = null
            }
            if (this.stopUnanchoredHighlightRetries === stop) {
                this.stopUnanchoredHighlightRetries = null
            }
        }
        const isCurrentRetry = () =>
            retryGeneration === this.unanchoredHighlightRetryGeneration
        const scheduleNextAttempt = () => {
            const elapsedMs = Date.now() - startedAt
            if (elapsedMs >= UNANCHORED_HIGHLIGHT_RETRY_WINDOW_MS) {
                stop()
                return
            }
            retryTimeout = setTimeout(
                () => void attempt(),
                elapsedMs < UNANCHORED_HIGHLIGHT_FAST_RETRY_PHASE_MS
                    ? UNANCHORED_HIGHLIGHT_FAST_RETRY_INTERVAL_MS
                    : UNANCHORED_HIGHLIGHT_SLOW_RETRY_INTERVAL_MS,
            )
        }
        const attempt = async () => {
            retryTimeout = null
            if (!isCurrentRetry()) {
                return
            }
            if (!domChangedSinceLastAttempt) {
                scheduleNextAttempt()
                return
            }

            domChangedSinceLastAttempt = false
            const unanchoredSelectors =
                this.getUnanchoredSelectorsForCurrentState()
            if (unanchoredSelectors.length === 0) {
                stop()
                return
            }

            const { signal } = this
            try {
                await this.renderHighlights(unanchoredSelectors)
            } catch (error) {
                if (signal.aborted) return
                this.reportRenderFailure(error)
            }
            if (signal.aborted || !isCurrentRetry()) {
                return
            }
            if (this.getUnanchoredSelectorsForCurrentState().length === 0) {
                stop()
                return
            }
            scheduleNextAttempt()
        }

        this.stopUnanchoredHighlightRetries = stop
        observer.observe()
        scheduleNextAttempt()
    }

    private renderHighlightsEffect(
        selectors: SelectorEntity[],
        options: RenderHighlightsOptions = {},
    ): Effect.Effect<void, unknown> {
        return Effect.gen({ self: this }, function* () {
            const { annotations } = this.dependencies

            if (this.shouldSkipMemexPageAnchoring()) {
                return
            }

            const renderableSelectors = options.allowTextChunkSelectors
                ? selectors
                : this.getAutoRenderableSelectors(selectors)
            const visibleSelectors =
                this.getVisibleSelectorsForCurrentMode(renderableSelectors)
            const inputs = visibleSelectors.map((s) => ({
                ...s,
                colorValue: this.resolveSelectorColor(s),
                hoverUsers: getAnnotationMentionUsersForSelector(
                    this.globalState,
                    s.id,
                ),
                onPostClick: () => {
                    this.dependencies.events.emitDetached({
                        type: 'highlightClicked',
                        contentId: s.id,
                    })
                },
                onDrawingDragStart:
                    s.selector_type === 'drawing'
                        ? () => {
                              this.dependencies.events.emitDetached({
                                  type: 'drawingSelectorDragStarted',
                                  contentId: s.id,
                              })
                          }
                        : undefined,
                onDrawingMove:
                    s.selector_type === 'drawing'
                        ? async (updatedSelector: DrawingSelectorEntity) => {
                              await this.moveDrawingSelector(updatedSelector)
                          }
                        : undefined,
            }))
            if (this.isOrdinaryExtensionPage()) {
                return yield* this.pageHighlights.update({
                    inputs,
                    replaceAll: options.reconcilePage === true,
                    annotations,
                    read: () => this.state.renderedHighlights,
                    publish: (renderedHighlights) =>
                        this.setState({ renderedHighlights }),
                    signal: this.signal,
                })
            }
            const { renderedHighlights } = this.state
            const nextRenderedHighlights = new Map(renderedHighlights)
            for (const selector of selectors) {
                const existingHighlights =
                    this.getAllRenderedHighlightsForSelector(selector.id)
                if (existingHighlights.length > 0) {
                    annotations.removeHighlights(existingHighlights)
                }
                nextRenderedHighlights.delete(selector.id)
            }

            const { signal } = this
            const newlyRenderedHighlights =
                yield* annotations.renderHighlights(inputs)
            if (signal.aborted) {
                for (const highlights of newlyRenderedHighlights.values()) {
                    annotations.removeHighlights(highlights)
                }
                return
            }
            for (const [selectorId, highlights] of newlyRenderedHighlights) {
                nextRenderedHighlights.set(selectorId, highlights)
            }

            this.setState({
                renderedHighlights: nextRenderedHighlights,
            })
        })
    }

    renderHighlights(
        selectors: SelectorEntity[],
        options: RenderHighlightsOptions = {},
    ): Promise<void> {
        return Effect.runPromise(
            this.renderHighlightsEffect(selectors, options),
        )
    }

    private isSelectorLinkedToCurrentUser(selector: SelectorEntity): boolean {
        const currentUserId = this.globalState.user?.id?.trim()
        if (!currentUserId) {
            return false
        }

        if (selector.user_id?.trim() === currentUserId) {
            return true
        }

        return this.findAnnotationsBySelectorId(selector.id).some(
            (annotation) => annotation.user_id?.trim() === currentUserId,
        )
    }

    private getAllRenderedHighlightsForSelector(
        selectorId: string,
    ): HighlightElement[] {
        const { renderedHighlights } = this.state
        const { annotations } = this.dependencies
        return [
            ...new Set([
                ...(renderedHighlights.get(selectorId) ?? []),
                ...annotations.findHighlightsByContentId(selectorId),
            ]),
        ]
    }

    async renderOneHighlight(selector: TextSelectorEntity) {
        await this.renderHighlights([selector])
    }

    private async moveDrawingSelector(
        updatedSelector: DrawingSelectorEntity,
    ): Promise<void> {
        try {
            await this.dependencies.pageInteractions.updateSelector({
                selector: updatedSelector,
            })
            if (this.signal.aborted) return
            this.dependencies.updateContentEntity(updatedSelector)
        } catch (error) {
            this.deps.services.logger.error(
                'Failed to persist moved drawing selector',
                { selectorId: updatedSelector.id, error },
            )
            this.dependencies.events.emitDetached({
                type: 'showError',
                errorCategory: 'red',
                message: 'Failed to move drawing. Please try again.',
            })
            throw error
        }
    }

    async addHighlight(
        selection: Selection | Range,
        shouldRender: boolean = true,
        color: number = 1,
        content?: JSONContent,
    ): Promise<TextSelectorEntity | null> {
        const { annotations } = this.dependencies
        const currentContent = this.globalState.currentContentEntity
            ? this.globalState.contentEntities[
                  this.globalState.currentContentEntity
              ]
            : undefined
        if (!currentContent) {
            throw new Error('No current content found')
        }

        const { id: contentId, external_id: externalId } = currentContent
        if (!externalId) {
            throw new Error('No external ID found')
        }
        const userId = this.globalState.user?.id
        if (!userId) {
            throw new Error('No user ID found')
        }

        const selector = await annotations.createHighlightSelector(
            selection,
            contentId,
            externalId,
            userId,
            color,
        )
        if (!selector) {
            return null
        }

        if (content) {
            selector.content = content
        }

        if (shouldRender) {
            await this.renderHighlights([selector])
        }

        return selector
    }

    removeHighlight(selectorId: string) {
        this.pageHighlights.remove(selectorId)
        const { renderedHighlights } = this.state
        const { annotations } = this.dependencies
        const highlights = this.getAllRenderedHighlightsForSelector(selectorId)

        if (highlights.length > 0) {
            annotations.removeHighlights(highlights)
        }

        const nextRenderedHighlights = new Map(renderedHighlights)
        nextRenderedHighlights.delete(selectorId)
        this.setState({
            renderedHighlights: nextRenderedHighlights,
        })
    }

    async deleteHighlight(selectorId: string) {
        const annotation = this.findAnnotationBySelectorId(selectorId)
        if (!annotation) {
            return
        }
        await this.dependencies.deleteAnnotation(annotation.id)
    }

    selectHighlight(selectorId: string, searchRoot?: ParentNode): Range | null {
        const { renderedHighlights } = this.state
        const { annotations } = this.dependencies
        let highlights = searchRoot
            ? annotations.findHighlightsByContentId(selectorId, searchRoot)
            : renderedHighlights.get(selectorId)

        if (!highlights || highlights.length === 0) {
            const annotation = this.findAnnotationBySelectorId(selectorId)
            if (annotation) {
                highlights = annotations.findHighlightsByContentId(
                    selectorId,
                    searchRoot,
                )
            }
        }

        if (!highlights || highlights.length === 0) {
            return null
        }

        const selectorEntities = getSelectorEntitiesFromContentEntities(
            this.globalState.contentEntities,
        )
        const selector = selectorEntities[selectorId]

        // Remove focus from all other highlights
        for (const [otherSelectorId, otherHighlights] of renderedHighlights) {
            if (otherSelectorId !== selectorId) {
                if (
                    selector?.selector_type === 'text_chunk' &&
                    selectorEntities[otherSelectorId]?.selector_type ===
                        'text_chunk'
                ) {
                    this.removeHighlight(otherSelectorId)
                } else {
                    annotations.setHighlightFocus(otherHighlights, false)
                }
            }
        }

        // Focus this highlight
        let colorValue: string | undefined
        if (
            selector &&
            (selector.selector_type === 'text_selector' ||
                selector.selector_type === 'text_chunk')
        ) {
            colorValue = this.resolveSelectorColor(selector)
        }

        const selectedRect = annotations.selectHighlight(highlights, colorValue)
        if (!selectedRect) {
            return null
        }

        return this.dependencies.browser.createLiveHighlightReferenceRange(
            highlights,
        )
    }

    clearHighlightSelection(selectorId?: string): void {
        const { renderedHighlights } = this.state
        const { annotations } = this.dependencies
        for (const [highlightSelectorId, highlights] of renderedHighlights) {
            if (selectorId && highlightSelectorId !== selectorId) {
                continue
            }
            annotations.setHighlightFocus(highlights, false)
        }
    }

    async anchorAndScrollToSelector(contentId: string): Promise<void> {
        if (this.signal.aborted) return
        const selector = this.globalState.contentEntities[contentId] as
            | SelectorEntity
            | undefined

        if (!selector || selector.type !== 'selector') {
            this.deps.services.logger.error('Selector not found', { contentId })
            return
        }

        const currentContentEntityId = this.globalState.currentContentEntity
        if (
            !isSelectorOnCurrentPage({
                cache: this.globalState.contentEntities,
                currentContentEntityId,
                selector,
            })
        ) {
            if (this.dependencies.isExtensionContextInvalid()) {
                return
            }

            const { isWebApp } = this.dependencies.buildFlags

            try {
                if (isWebApp) {
                    if (
                        !this.dependencies.webExtension.isCommandBridgeReady()
                    ) {
                        if (
                            selector.selector_type === 'text_selector' ||
                            selector.selector_type === 'text_chunk'
                        ) {
                            await this.openInNewTabWithFragment(selector)
                        }
                        return
                    }
                    void this.dependencies.webExtension
                        .sendCommandBridgeMessage({
                            type: MEMEX_EXTENSION_COMMANDS.openPageAndScrollToSelector,
                            contentId: selector.target_id,
                            selectorId: selector.id,
                        })
                        .then((response) => {
                            if (response.status !== 'success') {
                                throw new Error(
                                    response.message ??
                                        'The extension could not open the page',
                                )
                            }
                        })
                        .catch((error) => {
                            this.deps.services.logger.error(
                                'Failed to send message to extension',
                                { error },
                            )
                            this.dependencies.errorHandling.events.emitDetached(
                                {
                                    type: 'captureError',
                                    error,
                                    options: {
                                        context:
                                            'annotations:open-page-and-scroll-to-selector',
                                        errorClass: 'yellow',
                                    },
                                },
                            )
                            // Fallback to text fragments if extension fails.
                            if (
                                selector.selector_type === 'text_selector' ||
                                selector.selector_type === 'text_chunk'
                            ) {
                                void this.openInNewTabWithFragment(selector)
                                return
                            }
                            this.dependencies.events.emitDetached({
                                type: 'showError',
                                errorCategory: 'red',
                                message:
                                    error instanceof Error
                                        ? error.message
                                        : 'The extension could not open the page',
                            })
                        })
                } else {
                    await this.dependencies.pageInteractions.openPageAndScrollToSelector(
                        {
                            contentId: selector.target_id,
                            selectorId: selector.id,
                        },
                    )
                }
            } catch (error) {
                this.deps.services.logger.error(
                    'Failed to open page and scroll to selector',
                    { error },
                )
            }
            return
        }
        const { renderedHighlights } = this.state
        let highlights = renderedHighlights?.get(contentId)

        if (!highlights || highlights.length === 0) {
            const annotation = this.findAnnotationBySelectorId(contentId)
            if (annotation) {
                highlights =
                    this.dependencies.annotations.findHighlightsByContentId(
                        contentId,
                    )
            }
        }

        if (!highlights || highlights.length === 0) {
            await this.renderHighlights([selector], {
                allowTextChunkSelectors: true,
            })
            highlights = this.state.renderedHighlights.get(contentId)
        }

        if (highlights && highlights.length > 0 && !this.signal.aborted) {
            this.scrollToHighlights(highlights)
        }
    }

    findAnnotationBySelectorId(selectorId: string): AnnotationEntity | null {
        const matchingAnnotations = this.findAnnotationsBySelectorId(selectorId)
        if (matchingAnnotations.length === 0) {
            return null
        }

        return matchingAnnotations[0]
    }

    findAnnotationsBySelectorId(selectorId: string): AnnotationEntity[] {
        return findAnnotationsBySelectorId(this.globalState, selectorId)
    }

    private async openInNewTabWithFragment(
        selector: TextSelectorEntity | TextChunkSelectorEntity,
    ) {
        let contentEntity = resolveEntityFromCache(
            this.globalState.contentEntities,
            selector.target_id,
        )
        if (!contentEntity && selector.target_entity) {
            contentEntity = selector.target_entity as ContentEntity
        }
        if (!contentEntity) {
            const entities =
                await this.dependencies.pageInteractions.getContentEntities({
                    contentIds: [selector.target_id],
                })
            contentEntity = entities[0]
        }

        if (contentEntity && !this.signal.aborted) {
            let url = getContentEntityUrl(
                contentEntity,
                this.dependencies.runtimeConfig,
            )

            if (url) {
                url = this.appendHighlightFragment(url, selector)
                this.dependencies.browser.openInNewTab(url)
            }
        }
    }

    private appendHighlightFragment(
        url: string,
        selector: TextSelectorEntity | TextChunkSelectorEntity,
    ): string {
        const { quote } = selector
        if (!quote) {
            return url
        }

        const prefix = 'prefix' in selector ? selector.prefix : undefined
        const suffix = 'suffix' in selector ? selector.suffix : undefined

        let fragment = ':~:text='
        if (prefix) {
            fragment += encodeURIComponent(prefix) + '-,'
        }
        fragment += encodeURIComponent(quote)
        if (suffix) {
            fragment += ',-' + encodeURIComponent(suffix)
        }

        const [baseUrl, existingHash] = url.split('#')
        if (existingHash) {
            return `${baseUrl}#${existingHash}${fragment}`
        }
        return `${baseUrl}#${fragment}`
    }

    scrollToHighlights(highlights: HighlightElement[]): void {
        const firstHighlight = highlights[0]
        const contentId = firstHighlight.getAttribute('data-content-id')
        if (contentId) {
            this.selectHighlight(contentId)
        }

        const { annotations } = this.dependencies
        annotations.scrollToHighlights(highlights)
    }

    resolveColor(colorId: number): string {
        return resolveHighlightColorValue(
            colorId,
            this.globalState.settings.settings?.highlightColors,
        )
    }

    resolveSelectorColor(selector: SelectorEntity): string {
        return resolveSelectorHighlightColorValue({
            selector,
            isLinkedToCurrentUser: () =>
                this.isSelectorLinkedToCurrentUser(selector),
            highlightColors:
                this.globalState.settings.settings?.highlightColors,
            publicUserProfilesById: this.globalState.publicUserProfilesById,
        })
    }

    refreshHighlightColors() {
        const { annotations } = this.dependencies
        const { renderedHighlights } = this.state
        const selectorEntities = getSelectorEntitiesFromContentEntities(
            this.globalState.contentEntities,
        )

        for (const [selectorId, highlights] of renderedHighlights) {
            const selector = selectorEntities[selectorId]
            if (!selector || !('color' in selector)) {
                continue
            }

            const colorValue = this.resolveSelectorColor(selector)
            this.pageHighlights.setColor(selectorId, colorValue)
            annotations.refreshHighlightColor(highlights, colorValue)
        }
    }
}
