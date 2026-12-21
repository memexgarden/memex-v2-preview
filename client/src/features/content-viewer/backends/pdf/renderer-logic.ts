import { ConfirmationDialogLogic } from '@/features/core/ui/components/confirmation-dialog'
import { Logic } from '@app/common/features/core/logic/logic'
import type { TaskState } from '@app/common/features/core/logic/logic'
import type { BrowserFileServiceInterface } from '@/services/browser-file'
import type { PluginRegistry } from '@embedpdf/react-pdf-viewer'
import {
    type ViewerAnnotationIntegration,
    unregisterViewerAnnotationIntegration,
} from '../../annotation-integration'
import type { OptionsContextType } from '@/options-script/types'
import type { PdfContentEntity } from '@app/common/features/page-interactions/types'
import type { PdfToolbarControls, ViewerResolvedDocument } from '../../types'
import type { ReaderDocumentPagePart } from '@/features/in-page-ui/phone-shell/types'
import type { PdfViewerDocument } from './resolve'

interface PdfDocumentRendererLogicDependencies {
    context: OptionsContextType
    resolvedDocument: ViewerResolvedDocument<
        PdfContentEntity,
        PdfViewerDocument
    >
    document: PdfViewerDocument
    browserFile: BrowserFileServiceInterface
    onPdfToolbarControlsChanged:
        | ((controls: PdfToolbarControls | null) => void)
        | undefined
    onDocumentRendered: (() => void) | undefined
    onPdfAnnotationStyleMenuRequested: (() => void) | undefined
    pdfZoomPercent: number | undefined
    pdfAnnotationEditorMode: 'none' | 'ink' | 'stamp' | undefined
    pdfConfirmTextMarkupAnnotations: boolean | undefined
    pdfAnnotationColorId?: number
    pdfAnnotationColor?: string
    pdfNavigationLocked?: boolean
    pdfPageControlsBottomInset?: string
    pdfViewportTopInset?: string
    onPdfDialogOpenChange?: (isOpen: boolean) => void
}

interface PdfDocumentRendererLogicState {
    pdfObjectUrl: string | null
    loadDocumentState: TaskState
    loadDocumentError: string | null
}

type Ref<T> = { current: T }

function createRef<T>(current: T): Ref<T> {
    return { current }
}

export type PdfViewerEvent = Parameters<
    Parameters<NonNullable<OptionsContextType['events']['listen']>>[0]
>[0]

/**
 * The renderer's EmbedPDF actions for keyboard input and viewer events. They
 * live in the renderer module next to the EmbedPDF helpers they use.
 */
export type PdfRendererViewerActions = {
    handleReady(logic: PdfDocumentRendererLogic, registry: PluginRegistry): void
    handleKeyDown(logic: PdfDocumentRendererLogic, event: KeyboardEvent): void
    handleViewerEvent(
        logic: PdfDocumentRendererLogic,
        event: PdfViewerEvent,
    ): void
}

type PdfDocumentRendererLogicDeps = {
    viewerActions: PdfRendererViewerActions
    initialInputs: PdfDocumentRendererLogicDependencies
}

/** Owns post-render PDF integration workflows and their cleanups. */
export class PdfDocumentRendererLogic extends Logic<
    PdfDocumentRendererLogicDeps,
    PdfDocumentRendererLogicState,
    never,
    { confirmation: ConfirmationDialogLogic }
> {
    private stopViewerEvents: (() => void) | null = null
    private requestId = 0
    private ready = false
    private objectUrl: {
        url: string
        browserFile: BrowserFileServiceInterface
    } | null = null
    readonly containerRef = createRef<HTMLDivElement | null>(null)
    readonly registryRef = createRef<PluginRegistry | null>(null)
    pdfNavigationLockedRef = createRef(
        this.currentInputs.pdfNavigationLocked === true,
    )
    embedPdfTextSelectionCleanupRef = createRef<(() => void) | null>(null)
    embedPdfDocumentCleanupRef = createRef<(() => void) | null>(null)
    embedPdfAnnotationIntegrationRef =
        createRef<ViewerAnnotationIntegration | null>(null)
    private detachPagePart: (() => void) | null = null
    annotationLoadedDocumentIdsRef = createRef(new Set<string>())
    nativeAnnotationSaveIdsRef = createRef(new Set<string>())
    // These transient maps are consumed by the EmbedPDF integration, whose
    // feature-local record types remain private to the renderer module.
    // oxlint-disable-next-line typescript/no-explicit-any
    nativeAnnotationSavePromisesRef = createRef(new Map<string, any>())
    // oxlint-disable-next-line typescript/no-explicit-any
    pendingAnnotationAppearancePatchesRef = createRef(new Map<string, any>())
    previousPdfSelectionKeyRef = createRef<string | null>(null)
    // oxlint-disable-next-line typescript/no-explicit-any
    activePdfTextSelectionRef = createRef<any>(null)
    // oxlint-disable-next-line typescript/no-explicit-any
    latestPdfTextSelectionRef = createRef<any>(null)
    // oxlint-disable-next-line typescript/no-explicit-any
    pendingPdfImageSelectionsRef = createRef(new Map<string, any>())
    // oxlint-disable-next-line typescript/no-explicit-any
    pendingEmbedPdfTextMarkupRecolorsRef = createRef(new Map<string, any>())
    pendingEmbedPdfSelectorDeletesRef = createRef(new Set<string>())
    // oxlint-disable-next-line typescript/no-explicit-any
    pendingNativePdfTextSelectionActionRef = createRef<any>(null)
    focusedPdfSelectorIdsRef = createRef(new Set<string>())
    shiftKeyDownRef = createRef(false)
    pdfAnnotationColorIdRef = createRef(this.currentInputs.pdfAnnotationColorId)
    pdfAnnotationColorRef = createRef(this.currentInputs.pdfAnnotationColor)

    disposeEmbedPdfIntegrationResources(): void {
        this.embedPdfTextSelectionCleanupRef.current?.()
        this.embedPdfTextSelectionCleanupRef.current = null
        this.embedPdfDocumentCleanupRef.current?.()
        this.embedPdfDocumentCleanupRef.current = null
        if (this.embedPdfAnnotationIntegrationRef.current) {
            unregisterViewerAnnotationIntegration(
                this.embedPdfAnnotationIntegrationRef.current,
            )
            this.embedPdfAnnotationIntegrationRef.current = null
        }
        this.detachPagePart?.()
        this.detachPagePart = null
        this.annotationLoadedDocumentIdsRef.current.clear()
        this.nativeAnnotationSaveIdsRef.current.clear()
        this.nativeAnnotationSavePromisesRef.current.clear()
        this.pendingAnnotationAppearancePatchesRef.current.clear()
        this.pendingPdfImageSelectionsRef.current.clear()
        this.pendingEmbedPdfTextMarkupRecolorsRef.current.clear()
    }

    setShiftKeyDown(shiftKeyDown: boolean): void {
        this.shiftKeyDownRef.current = shiftKeyDown
    }

    rememberEmbedPdfRegistry(registry: PluginRegistry | null): void {
        this.registryRef.current = registry
    }

    setEmbedPdfAnnotationIntegration(
        integration: ViewerAnnotationIntegration | null,
    ): void {
        this.embedPdfAnnotationIntegrationRef.current = integration
    }

    setEmbedPdfDocumentPagePart(pagePart: ReaderDocumentPagePart): void {
        this.detachPagePart?.()
        this.detachPagePart =
            this.currentInputs.context.globalLogic.registerReaderDocumentPagePart(
                () => this.currentInputs.resolvedDocument.entity.id,
                pagePart,
            )
    }

    setEmbedPdfTextSelectionCleanup(cleanup: (() => void) | null): void {
        this.embedPdfTextSelectionCleanupRef.current = cleanup
    }

    setEmbedPdfDocumentCleanup(cleanup: (() => void) | null): void {
        this.embedPdfDocumentCleanupRef.current = cleanup
    }

    setLatestPdfTextSelection(
        selection: PdfDocumentRendererLogic['latestPdfTextSelectionRef']['current'],
    ): void {
        this.latestPdfTextSelectionRef.current = selection
    }

    setPreviousPdfSelectionKey(selectionKey: string | null): void {
        this.previousPdfSelectionKeyRef.current = selectionKey
    }

    setFocusedPdfSelectorIds(selectorIds: Set<string>): void {
        this.focusedPdfSelectorIdsRef.current = selectorIds
    }

    clearPendingNativePdfTextSelectionAction(): void {
        this.pendingNativePdfTextSelectionActionRef.current = null
    }

    /** The renderer's current inputs, for the renderer module's actions. */
    get inputs(): PdfDocumentRendererLogicDependencies {
        return this.currentInputs
    }

    constructor(deps: PdfDocumentRendererLogicDeps) {
        super({
            deps,
            initialState: {
                pdfObjectUrl: null,
                loadDocumentState: 'pristine',
                loadDocumentError: null,
            },
            plugins: { confirmation: () => new ConfirmationDialogLogic({}) },
        })
    }

    protected async onInitialize(): Promise<void> {
        this.signal.addEventListener(
            'abort',
            () => {
                this.requestId += 1
                this.revokeObjectUrl()
            },
            { once: true },
        )
        this.ready = true
        this.trackShiftKey()
        this.listenForKeyboardActions()
        this.listenForViewerEvents()
        void this.loadDocument()
    }

    /** Tracks Shift so the Note action can route a reference to the last active editor. */
    private trackShiftKey(): void {
        const resetShiftKeyDown = () => {
            this.setShiftKeyDown(false)
        }
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Shift') {
                this.setShiftKeyDown(true)
            }
        }
        const handleKeyUp = (event: KeyboardEvent) => {
            if (event.key === 'Shift') {
                resetShiftKeyDown()
            }
        }
        const handleVisibilityChange = () => {
            if (document.visibilityState === 'hidden') {
                resetShiftKeyDown()
            }
        }

        window.addEventListener('keydown', handleKeyDown)
        window.addEventListener('keyup', handleKeyUp)
        window.addEventListener('blur', resetShiftKeyDown)
        document.addEventListener('visibilitychange', handleVisibilityChange)
        this.registerCleanup(() => {
            window.removeEventListener('keydown', handleKeyDown)
            window.removeEventListener('keyup', handleKeyUp)
            window.removeEventListener('blur', resetShiftKeyDown)
            document.removeEventListener(
                'visibilitychange',
                handleVisibilityChange,
            )
        })
    }

    /** Escape and Backspace act on the PDF's pending and selected annotations. */
    private listenForKeyboardActions(): void {
        const handleKeyDown = (event: KeyboardEvent) => {
            this.deps.viewerActions.handleKeyDown(this, event)
        }
        window.addEventListener('keydown', handleKeyDown, true)
        this.registerCleanup(() => {
            window.removeEventListener('keydown', handleKeyDown, true)
        })
    }

    handleEmbedPdfReady = (registry: PluginRegistry): void => {
        this.deps.viewerActions.handleReady(this, registry)
    }

    private listenForViewerEvents(): void {
        this.stopViewerEvents?.()
        this.stopViewerEvents = this.listen(
            this.currentInputs.context.events,
            (event) => {
                this.deps.viewerActions.handleViewerEvent(this, event)
            },
        )
    }

    protected onInputsChange(
        previous: PdfDocumentRendererLogicDependencies,
    ): void {
        this.pdfAnnotationColorIdRef.current =
            this.currentInputs.pdfAnnotationColorId
        this.pdfAnnotationColorRef.current =
            this.currentInputs.pdfAnnotationColor
        this.pdfNavigationLockedRef.current =
            this.currentInputs.pdfNavigationLocked === true
        if (
            this.ready &&
            previous.context.events !== this.currentInputs.context.events
        ) {
            this.listenForViewerEvents()
        }
        if (
            this.ready &&
            (previous.document !== this.currentInputs.document ||
                previous.browserFile !== this.currentInputs.browserFile)
        ) {
            void this.loadDocument()
        }
    }

    protected async onCleanup(): Promise<void> {
        this.requestId += 1
        this.revokeObjectUrl()
        this.disposeEmbedPdfIntegrationResources()
        this.currentInputs.onPdfToolbarControlsChanged?.(null)
        this.currentInputs.onPdfDialogOpenChange?.(false)
    }

    private async loadDocument(): Promise<void> {
        const requestId = ++this.requestId
        this.revokeObjectUrl()
        this.setState({ loadDocumentState: 'running', loadDocumentError: null })
        try {
            const bytes = await this.currentInputs.document.getBytes()
            if (requestId !== this.requestId || this.signal.aborted) {
                return
            }

            const pdfBytes = new ArrayBuffer(bytes.byteLength)
            new Uint8Array(pdfBytes).set(bytes)
            this.objectUrl = {
                browserFile: this.currentInputs.browserFile,
                url: this.currentInputs.browserFile.createObjectUrl(
                    new Blob([pdfBytes], { type: 'application/pdf' }),
                ),
            }
            this.setState({
                pdfObjectUrl: this.objectUrl.url,
                loadDocumentState: 'success',
            })
        } catch (error) {
            if (requestId === this.requestId) {
                this.currentInputs.context.bgModules.errorHandling.events.emitDetached(
                    {
                        type: 'captureError',
                        error,
                        options: {
                            context: 'pdf-viewer:load-document',
                            errorClass: 'red',
                        },
                    },
                )
                this.setState({
                    loadDocumentState: 'error',
                    loadDocumentError:
                        error instanceof Error ? error.message : String(error),
                })
                this.currentInputs.onDocumentRendered?.()
            }
        }
    }

    scheduleDocumentRendered(callback?: () => void): void {
        const timeout = window.setTimeout(() => {
            if (!this.signal.aborted) {
                callback?.()
            }
        }, 0)
        this.registerCleanup(() => window.clearTimeout(timeout))
    }

    private revokeObjectUrl(): void {
        if (!this.objectUrl) {
            return
        }
        this.objectUrl.browserFile.revokeObjectUrl(this.objectUrl.url)
        this.objectUrl = null
        this.setState({ pdfObjectUrl: null })
    }
}
