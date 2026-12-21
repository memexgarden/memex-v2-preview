import type { TaskState } from '@app/common/features/core/logic/logic'
import type { ContentEntity } from '@app/common/features/page-interactions/types'
import type { OptionsContextType } from '@/options-script/types'
import type {
    PdfToolbarControls,
    ViewerFileRequest,
    ViewerResolvedDocument,
    ViewerYoutubeToolMode,
} from '../types'
import { resolveViewerBackend } from '../registry'
import { type ViewerSidebarRequest } from '../viewer-sidebar-adapter'

export const PDF_ZOOM_DEFAULT_PERCENT = 100

const PDF_ZOOM_MIN_PERCENT = 25

export const PDF_ZOOM_STEP_PERCENT = 10

export const PDF_ZOOM_KEYBOARD_STEP_PERCENT = 1

const PDF_ZOOM_MAX_PERCENT = 400

export const PDF_NESTED_MENU_MIN_WIDTH = 190

export const PDF_NESTED_MENU_VIEWPORT_MARGIN = 8

export function clampPdfZoomPercent(value: number): number {
    if (!Number.isFinite(value)) {
        return PDF_ZOOM_DEFAULT_PERCENT
    }
    return Math.min(
        PDF_ZOOM_MAX_PERCENT,
        Math.max(PDF_ZOOM_MIN_PERCENT, Math.round(value)),
    )
}

export function parsePdfZoomPercentInput(value: string): number | null {
    const normalized = value.replace('%', '').trim()
    if (!normalized) {
        return null
    }
    const parsed = Number.parseFloat(normalized)
    if (!Number.isFinite(parsed)) {
        return null
    }
    return clampPdfZoomPercent(parsed)
}

export type ViewerResolution = {
    backend: Awaited<ReturnType<typeof resolveViewerBackend>>['backend']
    resolvedDocument: ViewerResolvedDocument
}

export type PdfNestedMenuSide = 'left' | 'right'

export type ContentViewerPageLogicState = {
    viewerNotesSharedResourceId: string | null
    loadState: TaskState
    loadError: string | null
    fileRequest: ViewerFileRequest | null
    backendContentEntity: ContentEntity | null
    resolution: ViewerResolution | null
    documentRenderCycle: number
    selectedLocalFile: File | null
    pdfDownloadState: TaskState
    pdfDownloadError: string | null
    isViewerSidebarResizing: boolean
}

/** The values the viewer page derives from its props and route. */
export type ContentViewerPageInputs = {
    context: OptionsContextType
    contentId: string | null
    url: string | null
    demoId: string | null
    selectorId: string | null
    searchParams: URLSearchParams
    setSearchParams: (
        nextInit: URLSearchParams,
        navigateOpts?: { replace?: boolean },
    ) => void
    onSavedContentEntityId: ((contentId: string) => void) | undefined
    viewerPublicToken: string | undefined
    viewerPublicNoteId: string | undefined
    viewerSharedResourceId: string | undefined
    isRouteUrlImportManaged: boolean | undefined
    shouldDeferViewerAutoSaveToTranscriptReader: boolean
    defaultPdfDrawingColorId: number
    toolMode: ViewerYoutubeToolMode | null
    initialSidebarRequest: ViewerSidebarRequest | null
    onLastBack: (() => void) | undefined
    navigate: (to: string, options?: { replace?: boolean }) => void
}

export type ViewerNotesSource = {
    effectiveSharedResourceId: string | undefined
    context:
        | {
              publicToken?: string
              publicNoteId?: string
              sharedResourceId?: string
          }
        | undefined
    key: string
}

export function getViewerNotesSource(params: {
    viewerPublicToken: string | undefined
    viewerPublicNoteId: string | undefined
    viewerSharedResourceId: string | undefined
    viewerNotesSharedResourceId: string | null
}): ViewerNotesSource {
    const { viewerPublicToken, viewerPublicNoteId } = params
    const effectiveSharedResourceId =
        params.viewerSharedResourceId ??
        params.viewerNotesSharedResourceId ??
        undefined
    const context =
        viewerPublicToken || viewerPublicNoteId || effectiveSharedResourceId
            ? {
                  ...(viewerPublicToken
                      ? { publicToken: viewerPublicToken }
                      : {}),
                  ...(viewerPublicNoteId
                      ? { publicNoteId: viewerPublicNoteId }
                      : {}),
                  ...(effectiveSharedResourceId
                      ? { sharedResourceId: effectiveSharedResourceId }
                      : {}),
              }
            : undefined
    const key =
        effectiveSharedResourceId ??
        viewerPublicToken ??
        viewerPublicNoteId ??
        'local'
    return { effectiveSharedResourceId, context, key }
}

export function isPdfResolution(resolution: ViewerResolution | null): boolean {
    return resolution?.resolvedDocument.entity.type === 'pdf'
}

export type StateUpdater<T> = T | ((current: T) => T)

type Ref<T> = { current: T }

export function createRef<T>(current: T): Ref<T> {
    return { current }
}

export type ContentViewerPageDeps = { initialInputs: ContentViewerPageInputs }

export type ContentViewerPdfToolbarState = {
    pdfZoomPercent: number | null
    pdfZoomInput: string
    isPdfDrawingActive: boolean
    isPdfManualImageActive: boolean
    pdfDrawingColorId: number
    /** Why the last color pick could not be saved; shown at the colors. */
    pdfColorSelectionError: string | null
    /** One of EmbedPDF's own dialogs (print, security, …) is open. */
    isPdfDialogOpen: boolean
    isPdfDrawingColorMenuOpen: boolean
    isPdfManualImageColorMenuOpen: boolean
    isPdfToolbarColorMenuOpen: boolean
    isPdfZoomMenuOpen: boolean
    isPdfDownloadMenuOpen: boolean
    isPdfPageSettingsMenuOpen: boolean
    isPdfExportSubmenuOpen: boolean
    pdfNestedMenuSide: PdfNestedMenuSide
    pdfToolbarControls: PdfToolbarControls | null
    rememberedPdfZoomPercent: number
    pdfDrawingControlElement: HTMLDivElement | null
    pdfZoomControlElement: HTMLDivElement | null
    pdfDownloadControlElement: HTMLDivElement | null
    pdfExportMenuTriggerElement: HTMLButtonElement | null
    pdfPageSettingsMenuTriggerElement: HTMLButtonElement | null
}
