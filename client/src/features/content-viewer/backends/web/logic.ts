import { Logic } from '@app/common/features/core/logic/logic'
import type { TaskState } from '@app/common/features/core/logic/logic'
import type { ContentEntity } from '@app/common/features/page-interactions/types'
import type { ThemeType } from '@/features/ui-theme/types'
import type { OptionsContextType } from '@/options-script/types'
import { VIEWER_CONTENT_RUNTIME_PATH } from '../../live-web-bridge'
import type { ViewerBackendRenderProps } from '../../types'
import {
    registerViewerYoutubeInjectionIntegration,
    type ViewerYoutubeInjectionIntegration,
    unregisterViewerYoutubeInjectionIntegration,
} from '../../youtube-injection-integration'
import { ViewerLivePageBridge } from './live-page-bridge'
import type { WebViewerDocument } from './resolve'
import { isLandingYoutubeDemoHtml } from './demo-pages'
import {
    buildWebViewerSrcDoc,
    buildInlineViewerDocumentHtml,
} from './viewer-document-html'

export type WebDocumentRendererProps = ViewerBackendRenderProps<
    ContentEntity,
    WebViewerDocument
>

export type WebDocumentRendererLogicDependencies = Pick<
    WebDocumentRendererProps,
    'context' | 'resolvedDocument' | 'onDocumentRendered'
>

type WebResolvedDocument = WebDocumentRendererProps['resolvedDocument']

export interface WebDocumentRendererLogicState {
    isYoutubeInjectionReady: boolean
    connectState: TaskState
    connectError: string | null
    shouldUseLiveProxyFallback: boolean
    frameId: string
    initialDocumentTheme: ThemeType
}

const LIVE_PROXY_READY_TIMEOUT_MS = 8000

function getWebViewerDocumentTitle(entity: ContentEntity): string {
    if ('title' in entity && typeof entity.title === 'string') {
        return entity.title
    }

    if ('description' in entity && typeof entity.description === 'string') {
        return entity.description
    }

    return 'Web page viewer'
}

function createViewerFrameId(): string {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) {
        return crypto.randomUUID()
    }

    return `memex-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

function getViewerParentOrigin(): string | null {
    if (typeof window === 'undefined') {
        return null
    }
    const origin = window.location.origin
    return origin && origin !== 'null' ? origin : null
}

function buildViewerContentRuntimeUrl(parentOrigin: string): string {
    return new URL(VIEWER_CONTENT_RUNTIME_PATH, `${parentOrigin}/`).toString()
}

function buildLiveProxyFrameUrl(params: {
    proxyFrameUrl: string
    frameId: string
}): string {
    const frameUrl = new URL(params.proxyFrameUrl)
    frameUrl.searchParams.set('frameId', params.frameId)
    const parentOrigin = getViewerParentOrigin()
    if (parentOrigin) {
        frameUrl.searchParams.set('parentOrigin', parentOrigin)
    }
    return frameUrl.toString()
}

export class WebDocumentRendererLogic extends Logic<
    {} & { initialInputs: WebDocumentRendererLogicDependencies },
    WebDocumentRendererLogicState
> {
    readonly inlineDocumentRef: { current: HTMLDivElement | null } = {
        current: null,
    }

    private iframeElement: HTMLIFrameElement | null = null
    private hasReportedReady = false
    private ready = false
    private pageBridge: ViewerLivePageBridge | null = null
    private activeBridgeFrameId: string | null = null
    /** Load events of the content iframe for the current document. */
    private iframeLoadCount = 0
    private srcDocCache: {
        html: string
        sourceUrl: string
        frameId: string
        srcDoc: string
    } | null = null
    private cleanupPageBridge: (() => void) | null = null
    private youtubeIntegration: ViewerYoutubeInjectionIntegration | null = null
    private liveProxyReadyTimeout: number | null = null
    private activeDocument: WebViewerDocument | null = null
    private activeSourceUrl: string | null = null
    private activeBridgeContext: Pick<
        OptionsContextType,
        'bgModules' | 'events' | 'globalLogic'
    > | null = null

    constructor(
        deps: {} & { initialInputs: WebDocumentRendererLogicDependencies },
    ) {
        super({
            deps,
            initialState: {
                isYoutubeInjectionReady: false,
                connectState: 'pristine',
                connectError: null,
                shouldUseLiveProxyFallback: false,
                frameId: createViewerFrameId(),
                initialDocumentTheme:
                    deps.initialInputs.context.globalLogic.state.colorTheme,
            },
        })
    }

    get liveProxyFallbackHtml(): string | null {
        return this.currentInputs.resolvedDocument.document.mode ===
            'live-proxy'
            ? (this.currentInputs.resolvedDocument.document.fallbackHtml ??
                  null)
            : null
    }

    get liveProxyFrameUrl(): string | null {
        return this.getLiveProxyFrameUrl(
            this.currentInputs.resolvedDocument,
            this.state,
        )
    }

    get srcDoc(): string | null {
        return this.getSrcDoc(this.currentInputs.resolvedDocument, this.state)
    }

    get inlineDocumentHtml(): string | null {
        return this.getInlineDocumentHtml(
            this.currentInputs.resolvedDocument,
            this.state,
        )
    }

    getDocumentTitle(resolvedDocument: WebResolvedDocument): string {
        return getWebViewerDocumentTitle(resolvedDocument.entity)
    }

    private getSnapshotHtml(
        resolvedDocument: WebResolvedDocument,
        state: Pick<
            WebDocumentRendererLogicState,
            'shouldUseLiveProxyFallback'
        >,
    ): string | null {
        const { document } = resolvedDocument
        if (document.mode === 'snapshot') {
            return document.html
        }

        return state.shouldUseLiveProxyFallback
            ? (document.fallbackHtml ?? null)
            : null
    }

    getLiveProxyFrameUrl(
        resolvedDocument: WebResolvedDocument,
        state: Pick<
            WebDocumentRendererLogicState,
            'shouldUseLiveProxyFallback' | 'frameId'
        >,
    ): string | null {
        const { document } = resolvedDocument
        if (
            document.mode !== 'live-proxy' ||
            state.shouldUseLiveProxyFallback
        ) {
            return null
        }

        return buildLiveProxyFrameUrl({
            proxyFrameUrl: document.proxyFrameUrl,
            frameId: state.frameId,
        })
    }

    getSrcDoc(
        resolvedDocument: WebResolvedDocument,
        state: Pick<
            WebDocumentRendererLogicState,
            'shouldUseLiveProxyFallback' | 'frameId' | 'initialDocumentTheme'
        >,
    ): string | null {
        const snapshotHtml = this.getSnapshotHtml(resolvedDocument, state)
        if (!snapshotHtml || isLandingYoutubeDemoHtml(snapshotHtml)) {
            return null
        }

        // Parsing and cleaning the stored HTML is costly; renders reuse it.
        const cached = this.srcDocCache
        if (
            cached?.html === snapshotHtml &&
            cached.sourceUrl === resolvedDocument.sourceUrl &&
            cached.frameId === state.frameId
        ) {
            return cached.srcDoc
        }
        const parentOrigin = getViewerParentOrigin()
        const srcDoc = buildWebViewerSrcDoc({
            html: snapshotHtml,
            sourceUrl: resolvedDocument.sourceUrl,
            ...(parentOrigin
                ? {
                      bridge: {
                          frameId: state.frameId,
                          parentOrigin,
                          runtimeUrl:
                              buildViewerContentRuntimeUrl(parentOrigin),
                          initialTheme: state.initialDocumentTheme,
                          includeUiStyles: true,
                      },
                  }
                : {}),
        })
        this.srcDocCache = {
            html: snapshotHtml,
            sourceUrl: resolvedDocument.sourceUrl,
            frameId: state.frameId,
            srcDoc,
        }
        return srcDoc
    }

    getInlineDocumentHtml(
        resolvedDocument: WebResolvedDocument,
        state: Pick<
            WebDocumentRendererLogicState,
            'shouldUseLiveProxyFallback'
        >,
    ): string | null {
        const snapshotHtml = this.getSnapshotHtml(resolvedDocument, state)
        if (!snapshotHtml || !isLandingYoutubeDemoHtml(snapshotHtml)) {
            return null
        }

        return buildInlineViewerDocumentHtml(snapshotHtml)
    }

    setIframeElement = (element: HTMLIFrameElement | null): void => {
        this.iframeElement = element
        if (!element || !this.ready || this.signal.aborted) {
            return
        }
        if (
            this.hasIframeDocument() &&
            this.activeBridgeFrameId !== this.state.frameId
        ) {
            this.initializePageBridge()
        }
    }

    protected override async onInitialize(): Promise<void> {
        this.signal.addEventListener(
            'abort',
            () => this.clearDocumentResources(),
            { once: true },
        )
        this.ready = true
        if (!this.hasDocumentChanged()) {
            this.activeBridgeContext = this.getBridgeContext()
            if (this.hasIframeDocument()) {
                this.initializePageBridge()
            } else if (this.inlineDocumentHtml) {
                this.initializeYoutubeIntegration()
            }
            return
        }
        this.applyResolvedDocument()
    }

    protected onInputsChange(): void {
        this.applyResolvedDocument()
    }

    private applyResolvedDocument(): void {
        if (!this.ready || this.signal.aborted) {
            return
        }

        if (this.hasDocumentChanged()) {
            this.initializeResolvedDocument()
            return
        }

        this.refreshPageBridge()
        this.pageBridge?.setPageEntity(
            this.currentInputs.resolvedDocument.entity,
        )
    }

    private hasIframeDocument(): boolean {
        return this.liveProxyFrameUrl != null || this.srcDoc != null
    }

    private initializeResolvedDocument() {
        const isDocumentSwitch = this.activeDocument !== null
        this.resetForResolvedDocument(isDocumentSwitch)
        this.activeDocument = this.currentInputs.resolvedDocument.document
        this.activeSourceUrl = this.currentInputs.resolvedDocument.sourceUrl
        this.activeBridgeContext = this.getBridgeContext()

        if (this.hasIframeDocument()) {
            if (!isDocumentSwitch) {
                this.initializePageBridge()
            }
            return
        }

        if (this.inlineDocumentHtml) {
            this.initializeYoutubeIntegration()
            this.reportDocumentRendered()
            return
        }

        this.reportDocumentRendered()
    }

    private hasDocumentChanged(): boolean {
        return (
            this.activeDocument !==
                this.currentInputs.resolvedDocument.document ||
            this.activeSourceUrl !==
                this.currentInputs.resolvedDocument.sourceUrl
        )
    }

    private refreshPageBridge() {
        if (
            !this.hasIframeDocument() ||
            this.hasSameBridgeContext(
                this.activeBridgeContext,
                this.getBridgeContext(),
            )
        ) {
            return
        }

        this.clearPageBridge()
        this.activeBridgeContext = this.getBridgeContext()
        this.initializePageBridge()
    }

    protected override async onCleanup(): Promise<void> {
        this.clearDocumentResources()
    }

    onIframeLoad = () => {
        if (!this.hasIframeDocument()) {
            return
        }
        // A second load is another document in the frame: the bridge
        // serves only the page the viewer opened.
        this.iframeLoadCount += 1
        if (this.iframeLoadCount > 1) {
            this.pageBridge?.markDocumentLeft()
        }
    }

    private resetForResolvedDocument(rotateFrameId: boolean) {
        this.clearDocumentResources()
        this.hasReportedReady = false
        this.iframeLoadCount = 0
        this.setState({
            isYoutubeInjectionReady: false,
            connectState: 'pristine',
            connectError: null,
            shouldUseLiveProxyFallback: false,
            initialDocumentTheme:
                this.currentInputs.context.globalLogic.state.colorTheme,
            ...(rotateFrameId ? { frameId: createViewerFrameId() } : {}),
        })
    }

    private clearDocumentResources() {
        this.clearLiveProxyReadyTimeout()
        this.clearPageBridge()
        this.clearYoutubeIntegration()
    }

    private initializeYoutubeIntegration() {
        this.clearYoutubeIntegration()

        const root = this.inlineDocumentRef.current
        const ownerDocument = root?.ownerDocument ?? null
        const ownerWindow = ownerDocument?.defaultView ?? null
        if (!root || !ownerDocument || !ownerWindow) {
            return
        }

        const integration: ViewerYoutubeInjectionIntegration = {
            sourceUrl: this.currentInputs.resolvedDocument.sourceUrl,
            ownerDocument,
            ownerWindow,
        }
        registerViewerYoutubeInjectionIntegration(integration)
        this.youtubeIntegration = integration
        this.setState({ isYoutubeInjectionReady: true })
    }

    private clearYoutubeIntegration() {
        if (!this.youtubeIntegration) {
            return
        }

        unregisterViewerYoutubeInjectionIntegration(this.youtubeIntegration)
        this.youtubeIntegration = null
    }

    private initializePageBridge() {
        const iframe = this.iframeElement
        if (!this.hasIframeDocument() || !iframe) {
            return
        }

        this.clearPageBridge()
        const frameId = this.state.frameId
        const { resolvedDocument } = this.currentInputs
        const bridge = new ViewerLivePageBridge({
            iframe,
            frameId,
            context: this.getBridgeContext(),
            page: {
                entity: resolvedDocument.entity,
                sourceUrl: resolvedDocument.sourceUrl,
                title: this.getDocumentTitle(resolvedDocument),
            },
        })
        if (this.iframeLoadCount > 1) {
            bridge.markDocumentLeft()
        }
        this.pageBridge = bridge
        this.activeBridgeFrameId = frameId
        this.setState({ connectState: 'running', connectError: null })

        const cleanupBridge = () => {
            bridge.destroy()
            if (this.pageBridge === bridge) {
                this.pageBridge = null
                this.activeBridgeFrameId = null
            }
            if (this.cleanupPageBridge === cleanupBridge) {
                this.cleanupPageBridge = null
            }
        }
        this.cleanupPageBridge = cleanupBridge

        void bridge
            .start()
            .then(() => {
                if (this.signal.aborted || this.pageBridge !== bridge) {
                    return
                }

                this.setState({ connectState: 'success' })
                this.reportDocumentRendered()
            })
            .catch((error) => {
                if (this.signal.aborted || this.pageBridge !== bridge) {
                    return
                }
                const message =
                    error instanceof Error ? error.message : String(error)
                this.setState({
                    connectState: 'error',
                    connectError: message,
                })
                this.currentInputs.context.bgModules.errorHandling.events.emitDetached(
                    {
                        type: 'captureError',
                        error,
                        options: {
                            context: 'web-viewer:page-bridge-start',
                            errorClass: 'yellow',
                        },
                    },
                )
                this.currentInputs.context.events.emitDetached({
                    type: 'showError',
                    errorCategory: 'red',
                    message: 'Could not connect viewer tools to this page.',
                })
            })

        if (
            this.liveProxyFrameUrl != null &&
            this.liveProxyFallbackHtml &&
            !this.hasReportedReady
        ) {
            this.liveProxyReadyTimeout = window.setTimeout(() => {
                if (!this.hasReportedReady) {
                    this.activateLiveProxyFallback()
                }
            }, LIVE_PROXY_READY_TIMEOUT_MS)
        }
    }

    private clearPageBridge() {
        this.cleanupPageBridge?.()
        this.cleanupPageBridge = null
        this.pageBridge = null
        this.activeBridgeFrameId = null
    }

    private clearLiveProxyReadyTimeout() {
        if (this.liveProxyReadyTimeout == null) {
            return
        }

        window.clearTimeout(this.liveProxyReadyTimeout)
        this.liveProxyReadyTimeout = null
    }

    private activateLiveProxyFallback() {
        this.clearDocumentResources()
        this.hasReportedReady = false
        this.iframeLoadCount = 0
        this.setState({
            isYoutubeInjectionReady: false,
            connectState: 'pristine',
            connectError: null,
            shouldUseLiveProxyFallback: true,
            frameId: createViewerFrameId(),
            initialDocumentTheme:
                this.currentInputs.context.globalLogic.state.colorTheme,
        })
    }

    private reportDocumentRendered() {
        if (this.hasReportedReady) {
            return
        }

        this.hasReportedReady = true
        this.clearLiveProxyReadyTimeout()
        this.currentInputs.onDocumentRendered?.()
    }

    private getBridgeContext(): Pick<
        OptionsContextType,
        'bgModules' | 'events' | 'globalLogic'
    > {
        const { bgModules, events, globalLogic } = this.currentInputs.context
        return { bgModules, events, globalLogic }
    }

    private hasSameBridgeContext(
        left: Pick<
            OptionsContextType,
            'bgModules' | 'events' | 'globalLogic'
        > | null,
        right: Pick<OptionsContextType, 'bgModules' | 'events' | 'globalLogic'>,
    ): boolean {
        return (
            left?.bgModules === right.bgModules &&
            left.events === right.events &&
            left.globalLogic === right.globalLogic
        )
    }
}
