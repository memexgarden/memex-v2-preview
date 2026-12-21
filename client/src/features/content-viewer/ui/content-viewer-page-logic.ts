import { goBack } from './viewer-back-navigation'
import { createViewerInitialState } from './viewer-initial-state'
import { HERO_PREVIEW_SLUG } from '@/features/demo-mode/config'
import { Logic } from '@app/common/features/core/logic/logic'
import type { TaskState } from '@app/common/features/core/logic/logic'
import { LatestRequest } from '@/features/cancellation/latest-request'
import type { ContentEntity } from '@app/common/features/page-interactions/types'
import type { ViewerFileRequest } from '../types'
import type { PdfViewerDocument } from '../backends/pdf/resolve'
import { PdfDownloadLogic } from './pdf-download-logic'
import {
    buildViewerSidebarOpenEvent,
    getViewerSidebarRequestKey,
} from '../viewer-sidebar-adapter'
import {
    buildViewerSaveData,
    canOpenOriginalSourceUrl,
    getCanonicalViewerContentEntityId,
    isUnsavedViewerEntity,
    isUnsavedYoutubeViewerEntity,
    shouldApplyViewerContentEntityUpdate,
    shouldUseViewerEntityAsMetadataFallback,
} from './page-document-helpers'
import { loadViewerDocument } from './viewer-document-load'
import {
    PDF_ZOOM_DEFAULT_PERCENT,
    getViewerNotesSource,
    isPdfResolution,
    createRef,
} from './page-model'
import type {
    ViewerResolution,
    ContentViewerPageLogicState,
    ContentViewerPageInputs,
    ViewerNotesSource,
    StateUpdater,
    ContentViewerPageDeps,
} from './page-model'
import { PdfToolbarLogic } from './pdf-toolbar-logic'

/**
 * Owns the viewer page state: loading the document, auto-saving an unsaved
 * one, the PDF toolbar state and opening the sidebar the route asks for. The
 * page itself remains a renderer over this state.
 */
export class ContentViewerPageLogic extends Logic<
    ContentViewerPageDeps,
    ContentViewerPageLogicState
> {
    private isStarted = false
    private stopViewerEntityUpdates: (() => void) | null = null
    private documentLoadRequest = new LatestRequest(this.signal)
    private autoSaveRequest = new LatestRequest(this.signal)
    lastLoadedDocumentRef = createRef<{
        entityId: string
        sourceUrl: string
    } | null>(null)
    readonly localFileInputRef = createRef<HTMLInputElement | null>(null)
    readonly viewerLayoutRef = createRef<HTMLDivElement | null>(null)
    readonly documentSurfaceRef = createRef<HTMLElement | null>(null)
    viewerAuthSessionPromiseRef = createRef<Promise<{
        id: string
    } | null> | null>(null)
    sharedReaderInviteClaimPromiseRef = createRef<{
        token: string
        promise: Promise<boolean>
    } | null>(null)
    previousSelectorCountRef = createRef(0)
    previousSelectorContentEntityIdRef = createRef<string | null>(null)
    scrolledSelectorIdRef = createRef<string | null>(null)
    viewerSidebarOpenedForEntityIdRef = createRef<string | null>(null)
    viewerAutoSaveRequestKeysRef = createRef(new Set<string>())
    preViewerDocumentTitleRef = createRef<string | null>(null)
    bgModulesRef = createRef(this.currentInputs.context.bgModules)
    globalLogicRef = createRef(this.currentInputs.context.globalLogic)
    eventsRef = createRef(this.currentInputs.context.events)

    /** The PDF toolbar, its menus and zoom; it lives as long as this Logic. */
    readonly pdfToolbar: PdfToolbarLogic

    constructor(deps: ContentViewerPageDeps) {
        const props = deps.initialInputs

        super({
            deps,
            initialState: createViewerInitialState(props),
        })
        this.pdfToolbar = new PdfToolbarLogic({
            getContext: () => this.currentInputs.context,
        })
    }

    protected async onInitialize(): Promise<void> {
        const signal = this.signal
        this.documentLoadRequest = new LatestRequest(signal)
        this.autoSaveRequest = new LatestRequest(signal)
        await this.pdfToolbar.initialize()
        if (signal.aborted) {
            return
        }
        this.updateContextRefs()
        this.isStarted = true
        const inputs = this.currentInputs
        this.setViewerNotesSharedResourceId(
            inputs.viewerSharedResourceId ?? null,
        )
        this.syncDocumentLoad()
        this.syncAutoSave()
        this.listenForViewerEntityUpdates()
        this.pdfToolbar.setPdfDrawingColorId(inputs.defaultPdfDrawingColorId)
        this.openInitialViewerSidebar()
    }

    protected async onCleanup(): Promise<void> {
        this.isStarted = false
        this.rememberLoadedDocument(null)
        this.currentInputs.context.globalLogic.setViewerStorageReady(false)
        this.restorePreViewerDocumentTitle()
        await this.pdfToolbar.cleanup()
    }

    protected onInputsChange(previous: ContentViewerPageInputs): void {
        this.updateContextRefs()
        // Until onInitialize runs it handles the current inputs itself.
        if (!this.isStarted) {
            return
        }

        const next = this.currentInputs
        const documentChanged =
            previous.contentId !== next.contentId || previous.url !== next.url
        const notesSourceChanged =
            previous.viewerPublicToken !== next.viewerPublicToken ||
            previous.viewerPublicNoteId !== next.viewerPublicNoteId ||
            previous.viewerSharedResourceId !== next.viewerSharedResourceId
        if (notesSourceChanged) {
            this.rememberLoadedDocument(null)
        }
        if (documentChanged) {
            this.resetDocumentLocalState()
        }
        if (documentChanged || notesSourceChanged) {
            this.setViewerNotesSharedResourceId(
                next.viewerSharedResourceId ?? null,
            )
        }
        if (documentChanged || previous.selectorId !== next.selectorId) {
            this.resetSelectorNavigation()
        }
        if (
            documentChanged ||
            previous.demoId !== next.demoId ||
            previous.searchParams !== next.searchParams ||
            previous.setSearchParams !== next.setSearchParams ||
            previous.onSavedContentEntityId !== next.onSavedContentEntityId ||
            notesSourceChanged
        ) {
            this.syncDocumentLoad()
        }
        if (
            previous.isRouteUrlImportManaged !== next.isRouteUrlImportManaged ||
            previous.shouldDeferViewerAutoSaveToTranscriptReader !==
                next.shouldDeferViewerAutoSaveToTranscriptReader ||
            previous.viewerPublicToken !== next.viewerPublicToken
        ) {
            this.syncAutoSave()
        }
        if (previous.context.events !== next.context.events) {
            this.listenForViewerEntityUpdates()
        }
        if (
            previous.defaultPdfDrawingColorId !== next.defaultPdfDrawingColorId
        ) {
            this.pdfToolbar.setPdfDrawingColorId(next.defaultPdfDrawingColorId)
        }
        // The sidebar request is a new object on each render, so this ran
        // after every commit before; the opened key keeps it to one open.
        this.openInitialViewerSidebar()
    }

    private onStateChange(previous: ContentViewerPageLogicState): void {
        const state = this.state
        if (previous.selectedLocalFile !== state.selectedLocalFile) {
            this.syncDocumentLoad()
        }

        const previousDocument = previous.resolution?.resolvedDocument
        const nextDocument = state.resolution?.resolvedDocument
        if (
            previousDocument?.entity.id !== nextDocument?.entity.id ||
            previousDocument?.entity.type !== nextDocument?.entity.type ||
            previousDocument?.sourceUrl !== nextDocument?.sourceUrl
        ) {
            this.syncAutoSave()
        }

        if (
            isPdfResolution(previous.resolution) &&
            !isPdfResolution(state.resolution)
        ) {
            this.pdfToolbar.resetPdfUi()
        }

        if (
            previous.loadState !== state.loadState ||
            previous.resolution !== state.resolution ||
            previous.viewerNotesSharedResourceId !==
                state.viewerNotesSharedResourceId
        ) {
            this.openInitialViewerSidebar()
        }
    }

    private updateContextRefs(): void {
        this.bgModulesRef.current = this.currentInputs.context.bgModules
        this.globalLogicRef.current = this.currentInputs.context.globalLogic
        this.eventsRef.current = this.currentInputs.context.events
    }

    getViewerNotesSource(
        inputs: Pick<
            ContentViewerPageInputs,
            | 'viewerPublicToken'
            | 'viewerPublicNoteId'
            | 'viewerSharedResourceId'
        >,
        state: Pick<ContentViewerPageLogicState, 'viewerNotesSharedResourceId'>,
    ): ViewerNotesSource {
        return getViewerNotesSource({
            viewerPublicToken: inputs.viewerPublicToken,
            viewerPublicNoteId: inputs.viewerPublicNoteId,
            viewerSharedResourceId: inputs.viewerSharedResourceId,
            viewerNotesSharedResourceId: state.viewerNotesSharedResourceId,
        })
    }

    private resetDocumentLocalState(): void {
        this.setSelectedLocalFile(null)
        this.pdfToolbar.setPdfZoomPercent(null)
        this.pdfToolbar.setPdfZoomInput(`${PDF_ZOOM_DEFAULT_PERCENT}`)
        this.pdfToolbar.rememberPdfZoomPercent(PDF_ZOOM_DEFAULT_PERCENT)
    }

    /** Loads the document of the current route unless it is already shown. */
    private syncDocumentLoad(): void {
        this.documentLoadRequest.cancel()
        const { contentId, url } = this.currentInputs
        const alreadyLoadedDocument = this.lastLoadedDocumentRef.current
        const isSameContentId =
            contentId != null && alreadyLoadedDocument?.entityId === contentId
        const isSameRawUrl =
            contentId == null &&
            url != null &&
            alreadyLoadedDocument?.sourceUrl === url
        if (isSameContentId || isSameRawUrl) {
            return
        }

        this.rememberLoadedDocument(null)
        void this.loadViewerDocument(this.documentLoadRequest.start())
    }

    /** Saves the shown document once when it is not saved yet. */
    private syncAutoSave(): void {
        this.autoSaveRequest.cancel()
        const {
            viewerPublicToken,
            isRouteUrlImportManaged,
            shouldDeferViewerAutoSaveToTranscriptReader,
        } = this.currentInputs
        if (
            viewerPublicToken ||
            isRouteUrlImportManaged ||
            shouldDeferViewerAutoSaveToTranscriptReader
        ) {
            return
        }

        const activeResolution = this.state.resolution
        if (activeResolution == null) {
            return
        }

        const entity = activeResolution.resolvedDocument.entity
        if (!isUnsavedViewerEntity(entity)) {
            return
        }

        const sourceUrl = activeResolution.resolvedDocument.sourceUrl.trim()
        if (!sourceUrl) {
            return
        }

        const requestKeys = this.viewerAutoSaveRequestKeysRef.current
        const requestKey = `${entity.type}:${entity.id}:${sourceUrl}`
        if (requestKeys.has(requestKey)) {
            return
        }
        requestKeys.add(requestKey)

        const saveSignal = this.autoSaveRequest.start()
        void this.saveCurrentViewerEntity({
            activeResolution,
            signal: saveSignal,
        }).catch((error) => {
            this.currentInputs.context.services.logger.error(
                'Error auto-saving viewer entity',
                { error },
            )
            requestKeys.delete(requestKey)
        })
    }

    private async saveCurrentViewerEntity(params?: {
        activeResolution?: ViewerResolution | null
        signal?: AbortSignal
    }): Promise<void> {
        const {
            viewerPublicToken,
            contentId,
            url,
            onSavedContentEntityId,
            searchParams,
            setSearchParams,
        } = this.currentInputs
        if (viewerPublicToken) {
            return
        }

        const activeResolution =
            params?.activeResolution ?? this.state.resolution
        const entity = activeResolution?.resolvedDocument.entity
        if (!activeResolution || !isUnsavedViewerEntity(entity)) {
            return
        }

        const sourceUrl = activeResolution.resolvedDocument.sourceUrl.trim()
        if (!sourceUrl) {
            return
        }

        if (entity.type === 'pdf') {
            await this.globalLogicRef.current.saveCurrentPage?.()
            return
        }

        const savedEntity =
            await this.bgModulesRef.current.pageInteractions.saveContentEntity({
                data: buildViewerSaveData({
                    entity,
                    sourceUrl,
                }),
            })
        if (params?.signal?.aborted) {
            return
        }

        this.globalLogicRef.current.addContentEntitiesToCache([savedEntity])
        const currentContentEntityId =
            getCanonicalViewerContentEntityId(savedEntity)
        this.globalLogicRef.current.activateViewerContent(
            currentContentEntityId,
            {
                readyForStorageOps: true,
            },
        )
        void this.globalLogicRef.current
            .loadNotesForContentId(currentContentEntityId)
            .then(() => {
                if (!params?.signal?.aborted) {
                    this.eventsRef.current.emitDetached({
                        type: 'rerenderHighlights',
                    })
                }
            })
            .catch((error) => {
                this.currentInputs.context.services.logger.error(
                    'Error loading viewer notes',
                    { error },
                )
            })

        this.rememberLoadedDocument({
            entityId: savedEntity.id,
            sourceUrl,
        })
        this.setResolution((currentResolution) => {
            if (
                !currentResolution ||
                currentResolution.resolvedDocument.sourceUrl !== sourceUrl ||
                currentResolution.resolvedDocument.entity.id !== entity.id
            ) {
                return currentResolution
            }

            return {
                ...currentResolution,
                resolvedDocument: {
                    ...currentResolution.resolvedDocument,
                    entity: savedEntity,
                },
            }
        })

        if (!viewerPublicToken && contentId == null && url != null) {
            if (onSavedContentEntityId) {
                onSavedContentEntityId(savedEntity.id)
                return
            }

            const nextParams = new URLSearchParams(searchParams)
            nextParams.set('contentId', savedEntity.id)
            nextParams.delete('url')
            setSearchParams(nextParams, { replace: true })
        }
    }

    private listenForViewerEntityUpdates(): void {
        this.stopViewerEntityUpdates?.()
        const unsubscribe = this.currentInputs.context.events.listen?.(
            (event) => {
                if (event.type === 'contentViewerEntityUpdated') {
                    this.applyViewerEntityUpdate(event.entity)
                }
            },
        )
        this.stopViewerEntityUpdates = unsubscribe
            ? this.registerCleanup(unsubscribe)
            : null
    }

    private applyViewerEntityUpdate(entity: ContentEntity): void {
        const { contentId, url } = this.currentInputs
        if (
            shouldUseViewerEntityAsMetadataFallback({
                contentId,
                sourceUrl:
                    this.state.resolution?.resolvedDocument.sourceUrl ??
                    url ??
                    null,
                entity,
            })
        ) {
            this.setBackendContentEntity(entity)
        }

        this.setResolution((currentResolution) => {
            if (!currentResolution) {
                return currentResolution
            }

            const currentEntity = currentResolution.resolvedDocument.entity
            const currentSourceUrl =
                currentResolution.resolvedDocument.sourceUrl.trim()

            if (
                !shouldApplyViewerContentEntityUpdate({
                    currentEntity,
                    currentSourceUrl,
                    updatedEntity: entity,
                })
            ) {
                return currentResolution
            }

            return {
                ...currentResolution,
                resolvedDocument: {
                    ...currentResolution.resolvedDocument,
                    entity,
                },
            }
        })
    }

    openMobileSummary = () => {
        const entity = this.state.resolution?.resolvedDocument.entity
        if (!entity) return
        const { context, searchParams } = this.currentInputs
        const threadId = searchParams.get('chatThreadId')
        context.events.emitDetached(
            buildViewerSidebarOpenEvent({
                request: threadId
                    ? { kind: 'agent-chat', threadId }
                    : { kind: 'summary' },
                contentEntityId: getCanonicalViewerContentEntityId(entity),
            }),
        )
    }

    // A preview has its content in memory before the sidebar mounts.
    onPreviewSidebarReady = () => {
        if (this.currentInputs.demoId !== HERO_PREVIEW_SLUG) return
        this.viewerSidebarOpenedForEntityIdRef.current = null
        this.openInitialViewerSidebar()
    }

    /** Opens the sidebar the route asks for, once per document and source. */
    private openInitialViewerSidebar(): void {
        const inputs = this.currentInputs
        const { initialSidebarRequest } = inputs
        const { loadState, resolution } = this.state
        const entity = resolution?.resolvedDocument.entity
        const isWaitingForSummaryYoutubeHydration =
            inputs.toolMode === 'summary' &&
            isUnsavedYoutubeViewerEntity(entity)
        if (
            loadState !== 'success' ||
            initialSidebarRequest == null ||
            entity == null ||
            isWaitingForSummaryYoutubeHydration
        ) {
            return
        }

        const notesSource = this.getViewerNotesSource(inputs, this.state)
        const resolvedEntityId = getCanonicalViewerContentEntityId(entity)
        const sidebarOpenKey = getViewerSidebarRequestKey({
            request: initialSidebarRequest,
            contentEntityId: resolvedEntityId,
            sourceContextKey: notesSource.key,
        })
        if (this.viewerSidebarOpenedForEntityIdRef.current === sidebarOpenKey) {
            return
        }

        this.rememberViewerSidebarOpen(sidebarOpenKey)
        inputs.context.events.emitDetached(
            buildViewerSidebarOpenEvent({
                request: initialSidebarRequest,
                contentEntityId: resolvedEntityId,
                sourceContext: notesSource.context,
            }),
        )
    }

    private startSharedReaderInviteClaim(
        token: string,
    ): Promise<boolean> | null {
        const trimmedToken = token.trim()
        if (!trimmedToken) {
            return null
        }

        const currentClaim = this.sharedReaderInviteClaimPromiseRef.current
        if (currentClaim?.token === trimmedToken) {
            return currentClaim.promise
        }

        const claimPromise =
            this.bgModulesRef.current.auth
                ?.ensureAnonymousUserForSharedInvite({
                    key: trimmedToken,
                })
                .then(() => true)
                .catch((error) => {
                    this.currentInputs.context.services.logger.error(
                        'Error claiming shared reader invite',
                        { error },
                    )
                    if (
                        this.sharedReaderInviteClaimPromiseRef.current
                            ?.token === trimmedToken
                    ) {
                        this.rememberSharedReaderInviteClaim(null)
                    }
                    return false
                }) ?? Promise.resolve(false)

        this.rememberSharedReaderInviteClaim({
            token: trimmedToken,
            promise: claimPromise,
        })

        return claimPromise
    }

    private loadViewerDocument = (loadSignal: AbortSignal): Promise<void> =>
        loadViewerDocument(
            {
                viewer: this,
                inputs: this.currentInputs,
                selectedLocalFile: this.state.selectedLocalFile,
                startSharedReaderInviteClaim: (token) =>
                    this.startSharedReaderInviteClaim(token),
            },
            loadSignal,
        )

    async downloadOriginalPdfFromViewer(): Promise<void> {
        const { resolution, pdfDownloadState } = this.state
        if (!resolution || pdfDownloadState === 'running') {
            return
        }

        const { context } = this.currentInputs
        const pdfDownloadLogic = new PdfDownloadLogic({
            browserFileService: context.services.browserFile,
            scheduleTimeout: (callback, delayMs) => {
                window.setTimeout(callback, delayMs)
            },
        })
        const pdfDocument = resolution.resolvedDocument
            .document as PdfViewerDocument
        const sourceUrl = resolution.resolvedDocument.sourceUrl
        await this.downloadOriginalPdf(async (signal) => {
            try {
                await pdfDownloadLogic.downloadOriginalPdf({
                    document: pdfDocument,
                    entity: resolution.resolvedDocument.entity,
                    sourceUrl,
                })
                if (signal.aborted) {
                    return
                }
                this.pdfToolbar.setIsPdfDownloadMenuOpen(false)
            } catch (error) {
                context.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'content-viewer:download-original-pdf',
                        errorClass: 'red',
                    },
                })
                context.events.emitDetached({
                    type: 'showError',
                    errorCategory: 'red',
                    message:
                        error instanceof Error
                            ? error.message
                            : 'Failed to export original PDF',
                })
                throw error
            }
        })
    }

    /**
     * Opens the notes of the shown document with the viewer's notes source,
     * so shared and public notes open from a shared reader.
     */
    openMobileViewerSidebar(
        contentEntityId: string | null | undefined,
        sourceContext: ViewerNotesSource['context'],
    ): void {
        if (contentEntityId == null) {
            return
        }

        this.pdfToolbar.closePdfToolbarMenus()
        this.currentInputs.context.events.emitDetached({
            type: 'sidebarOpen',
            route: 'notes',
            mode: 'sidebar',
            forceOpen: true,
            notesContentEntityId: contentEntityId,
            sourceContext,
        })
    }

    openOriginalSourceUrl(sourceUrl: string): void {
        if (
            typeof window === 'undefined' ||
            !canOpenOriginalSourceUrl(sourceUrl)
        ) {
            return
        }

        window.open(sourceUrl, '_blank', 'noopener,noreferrer')
    }

    /** A tweet goes back to its source; anything else leaves the viewer. */
    goBackFromHeader(isTwitterDocument: boolean, isMobilePhone: boolean): void {
        const twitterSourceUrl = isTwitterDocument
            ? this.state.resolution?.resolvedDocument.sourceUrl
            : null
        if (
            twitterSourceUrl &&
            canOpenOriginalSourceUrl(twitterSourceUrl) &&
            typeof window !== 'undefined'
        ) {
            window.location.assign(twitterSourceUrl)
            return
        }

        goBack(this.currentInputs, isMobilePhone)
    }

    rememberLoadedDocument(
        document: { entityId: string; sourceUrl: string } | null,
    ): void {
        this.lastLoadedDocumentRef.current = document
    }

    rememberSharedReaderInviteClaim(
        claim: {
            token: string
            promise: Promise<boolean>
        } | null,
    ): void {
        this.sharedReaderInviteClaimPromiseRef.current = claim
    }

    rememberViewerAuthSession(
        session: Promise<{ id: string } | null> | null,
    ): void {
        this.viewerAuthSessionPromiseRef.current = session
    }

    resetSelectorNavigation(): void {
        this.scrolledSelectorIdRef.current = null
        this.viewerSidebarOpenedForEntityIdRef.current = null
    }

    rememberScrolledSelector(selectorId: string): void {
        this.scrolledSelectorIdRef.current = selectorId
    }

    startSelectorTracking(contentEntityId: string | null): void {
        this.previousSelectorContentEntityIdRef.current = contentEntityId
        this.previousSelectorCountRef.current = 0
    }

    rememberSelectorCount(count: number): void {
        this.previousSelectorCountRef.current = count
    }

    rememberViewerSidebarOpen(key: string): void {
        this.viewerSidebarOpenedForEntityIdRef.current = key
    }

    applyViewerDocumentType(documentType: string | null): (() => void) | void {
        if (!documentType) {
            delete document.body.dataset.memexViewerDocumentType
            return
        }

        document.body.dataset.memexViewerDocumentType = documentType
        return () => {
            delete document.body.dataset.memexViewerDocumentType
        }
    }

    /** Keep the document identifiable even with the sidebar collapsed. */
    syncBrowserDocumentTitle(documentTitle: string | null | undefined): void {
        const title = documentTitle?.trim()
        if (!title) {
            this.restorePreViewerDocumentTitle()
            return
        }

        if (this.preViewerDocumentTitleRef.current == null) {
            this.preViewerDocumentTitleRef.current = document.title
        }
        document.title = title
    }

    private restorePreViewerDocumentTitle(): void {
        if (this.preViewerDocumentTitleRef.current == null) {
            return
        }

        document.title = this.preViewerDocumentTitleRef.current
        this.preViewerDocumentTitleRef.current = null
    }

    scrollToDeepLinkedSelector(params: {
        selectorId: string | null
        deepLinkedSelectorReady: boolean
        hasDocumentRendered: boolean
        isPdfDocument: boolean
    }): void {
        const { selectorId } = params
        if (
            !params.hasDocumentRendered ||
            params.isPdfDocument ||
            !selectorId ||
            !params.deepLinkedSelectorReady ||
            this.scrolledSelectorIdRef.current === selectorId
        ) {
            return
        }

        this.rememberScrolledSelector(selectorId)
        this.currentInputs.context.events.emitDetached({
            type: 'scrollToHighlight',
            contentId: selectorId,
        })
    }

    /** Redraws the highlights when the document gains or changes highlights. */
    rerenderHighlightsForSelectorCount(params: {
        currentViewerContentEntityId: string | null
        currentViewerSelectorCount: number
        hasDocumentRendered: boolean
        isPdfDocument: boolean
    }): void {
        const { currentViewerContentEntityId, currentViewerSelectorCount } =
            params
        if (
            this.previousSelectorContentEntityIdRef.current !==
            currentViewerContentEntityId
        ) {
            this.startSelectorTracking(currentViewerContentEntityId)
        }

        const previousSelectorCount = this.previousSelectorCountRef.current
        const shouldTriggerRerender =
            params.hasDocumentRendered &&
            currentViewerSelectorCount > 0 &&
            (params.isPdfDocument
                ? currentViewerSelectorCount !== previousSelectorCount
                : previousSelectorCount === 0)

        if (shouldTriggerRerender) {
            this.currentInputs.context.events.emitDetached({
                type: 'rerenderHighlights',
            })
        }

        this.rememberSelectorCount(currentViewerSelectorCount)
    }

    downloadOriginalPdf(
        task: (signal: AbortSignal) => Promise<void>,
    ): Promise<void> {
        return this.executeTask('pdfDownload', () => task(this.signal))
    }

    private update<K extends keyof ContentViewerPageLogicState>(
        key: K,
        update: StateUpdater<ContentViewerPageLogicState[K]>,
    ) {
        const previous = this.state
        const current = previous[key]
        this.setState({
            [key]:
                typeof update === 'function'
                    ? (
                          update as (
                              value: ContentViewerPageLogicState[K],
                          ) => ContentViewerPageLogicState[K]
                      )(current)
                    : update,
        } as Pick<ContentViewerPageLogicState, K>)
        if (this.state !== previous) {
            this.onStateChange(previous)
        }
    }

    setViewerNotesSharedResourceId = (value: StateUpdater<string | null>) =>
        this.update('viewerNotesSharedResourceId', value)
    setLoadState = (value: StateUpdater<TaskState>) =>
        this.update('loadState', value)
    setLoadError = (value: StateUpdater<string | null>) =>
        this.update('loadError', value)
    setFileRequest = (value: StateUpdater<ViewerFileRequest | null>) =>
        this.update('fileRequest', value)
    setBackendContentEntity = (value: StateUpdater<ContentEntity | null>) =>
        this.update('backendContentEntity', value)
    setResolution = (value: StateUpdater<ViewerResolution | null>) =>
        this.update('resolution', value)
    setDocumentRenderCycle = (value: StateUpdater<number>) =>
        this.update('documentRenderCycle', value)
    setSelectedLocalFile = (value: StateUpdater<File | null>) =>
        this.update('selectedLocalFile', value)
    setIsViewerSidebarResizing = (value: StateUpdater<boolean>) =>
        this.update('isViewerSidebarResizing', value)
}
