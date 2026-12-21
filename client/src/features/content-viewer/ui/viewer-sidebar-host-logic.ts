import type { OptionsContextType } from '@/options-script/types'
import { Logic } from '@app/common/features/core/logic/logic'
import type { ErrorHandlingBackgroundRemoteInterface } from '@/features/error-handling/background/types'
import {
    READER_NOTES_DEFAULT_WIDTH,
    getReaderNotesMaxWidth,
    readReaderNotesWidth,
    rememberReaderNotesWidth,
} from '../storage/reader-notes-width'

interface Dependencies {
    viewerLayoutRef: { current: HTMLDivElement | null }
    documentSurfaceRef: { current: HTMLElement | null }
    errorHandling: ErrorHandlingBackgroundRemoteInterface
}

interface State {
    /** The width a newly mounted sidebar starts with. */
    readerNotesWidth: number
    /** The widest the sidebar can be dragged, so it stores what it shows. */
    readerNotesMaxWidth: number
}

interface Props {
    events: OptionsContextType['events']
    isMobilePhone: boolean
    viewportWidth: number
    isPdfDocument: boolean
    onResizeActiveChange: (isActive: boolean) => void
}

function lockDocumentSurfaceForResize(surface: HTMLElement | null): void {
    if (!surface) {
        return
    }

    const width = surface.getBoundingClientRect().width
    if (!Number.isFinite(width) || width <= 0) {
        return
    }

    surface.style.width = `${width}px`
    surface.style.pointerEvents = 'none'
    surface.dataset.pdfResizeLocked = 'true'
}

function unlockDocumentSurfaceForResize(surface: HTMLElement | null): void {
    if (!surface) {
        return
    }

    surface.style.removeProperty('width')
    surface.style.removeProperty('pointer-events')
    surface.removeAttribute('data-pdf-resize-locked')
}

export class ViewerSidebarHostLogic extends Logic<
    Dependencies & { initialInputs: Props },
    State
> {
    private readonly pdfResizeUnlockAnimationFrameRef: {
        current: number | null
    } = { current: null }

    constructor(deps: Dependencies & { initialInputs: Props }) {
        super({
            deps,
            initialState: {
                readerNotesWidth:
                    typeof window === 'undefined'
                        ? READER_NOTES_DEFAULT_WIDTH
                        : readReaderNotesWidth(window),
                readerNotesMaxWidth: getReaderNotesMaxWidth(
                    deps.initialInputs.viewportWidth,
                ),
            },
        })
    }

    protected onInputsChange(previous: Props): void {
        const { isMobilePhone, viewportWidth } = this.currentInputs
        if (isMobilePhone && !previous.isMobilePhone) this.disconnectResize()
        if (previous.viewportWidth !== viewportWidth) {
            this.setState({
                readerNotesMaxWidth: getReaderNotesMaxWidth(viewportWidth),
            })
        }
    }

    private clearPdfResizeUnlockAnimationFrame = () => {
        if (this.pdfResizeUnlockAnimationFrameRef.current == null) {
            return
        }

        window.cancelAnimationFrame(
            this.pdfResizeUnlockAnimationFrameRef.current,
        )
        this.pdfResizeUnlockAnimationFrameRef.current = null
    }

    protected async onCleanup(): Promise<void> {
        this.disconnectResize()
    }

    startResize = () => {
        this.currentInputs.onResizeActiveChange(true)
        if (!this.currentInputs.isPdfDocument) return
        this.clearPdfResizeUnlockAnimationFrame()
        lockDocumentSurfaceForResize(this.deps.documentSurfaceRef.current)
    }

    endResize = (width?: number) => {
        this.currentInputs.onResizeActiveChange(false)
        if (width != null) {
            try {
                this.setState({
                    readerNotesWidth: rememberReaderNotesWidth(window, width),
                })
            } catch (error) {
                this.deps.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'Reader notes column width storage',
                        errorClass: 'yellow',
                    },
                })
                this.currentInputs.events.emitDetached({
                    type: 'showError',
                    errorCategory: 'yellow',
                    message: 'Could not save your sidebar width.',
                })
            }
        }
        if (!this.currentInputs.isPdfDocument) return
        this.clearPdfResizeUnlockAnimationFrame()

        this.pdfResizeUnlockAnimationFrameRef.current =
            window.requestAnimationFrame(() => {
                this.pdfResizeUnlockAnimationFrameRef.current = null
                unlockDocumentSurfaceForResize(
                    this.deps.documentSurfaceRef.current,
                )
            })
    }

    updateViewerSidebarLayout = (update: {
        displayMode: 'overlay' | 'sidepanel'
        width?: number
        sidebarMode: string
    }) => {
        const layout = this.deps.viewerLayoutRef.current
        if (!layout) {
            return
        }

        if (
            update.displayMode !== 'sidepanel' ||
            update.sidebarMode !== 'sidebar' ||
            typeof update.width !== 'number'
        ) {
            layout.style.gridTemplateColumns = 'minmax(0, 1fr)'
            return
        }

        layout.style.setProperty(
            'grid-template-columns',
            `minmax(0, 1fr) ${update.width}px`,
        )
    }

    collapseSidebar = () => {
        this.currentInputs.events.emitDetached({
            type: 'dashboardSidebarCloseRequested',
        })
    }

    private disconnectResize = () => {
        this.clearPdfResizeUnlockAnimationFrame()
        unlockDocumentSurfaceForResize(this.deps.documentSurfaceRef.current)
        this.deps.viewerLayoutRef.current?.style.removeProperty(
            'grid-template-columns',
        )
    }
}
