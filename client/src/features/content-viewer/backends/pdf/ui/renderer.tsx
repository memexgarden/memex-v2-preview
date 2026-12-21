import { useEffect, type FC, type MutableRefObject } from 'react'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { ConfirmationDialog } from '@/features/core/ui/components/confirmation-dialog'
import { MessagePanel } from '@/features/core/ui/registry/message-panel/message-panel'

import {
    type AnnotationCapability,
    type DocumentManagerCapability,
    type FullscreenCapability,
    type HistoryCapability,
    type MenuItem,
    PDFViewer,
    type PrintCapability,
    type PDFViewerConfig,
    type PluginRegistry,
    type ResponsiveRules,
    type RenderCapability,
    type ScrollCapability,
    ScrollStrategy,
    type SelectionCapability,
    type SearchCapability,
    SpreadMode,
    type SpreadCapability,
    type ThumbnailCapability,
    type TilingCapability,
    type ToolbarItem,
    type TrackedAnnotation,
    type UICapability,
    type ViewportCapability,
    type ZoomCapability,
    type ZoomLevel,
    ZoomMode,
    registerIcons,
} from '@embedpdf/react-pdf-viewer'
import type { CaptureCapability } from '@embedpdf/plugin-capture'
import type { Command, CommandsCapability } from '@embedpdf/plugin-commands'
import type { ScrollState } from '@embedpdf/plugin-scroll'
import {
    MatchFlag,
    PdfAnnotationBorderStyle,
    PdfAnnotationSubtype,
    type PdfLinkAnnoObject,
    type PdfAnnotationObject,
    type PdfEngineError,
    type Rect,
} from '@embedpdf/models'
import embedPdfWasmUrl from '@embedpdf/snippet/dist/pdfium.wasm?url'
import type { HighlightElement } from '@/features/annotations/highlighter'
import type { Selector } from '@/features/annotations/types/api'
import type {
    ContentEntity,
    AnnotationEntity,
    DrawingSelectorEntity,
    ImageContentEntity,
    ImageSelectorEntity,
    PdfContentEntity,
    PdfDrawingStroke,
    SelectorEntity,
    TextChunkSelectorEntity,
    TextSelectorEntity,
    ContentEntityReference,
} from '@app/common/features/page-interactions/types'
import {
    filterContentEntityReferences,
    getContentEntityReferenceIds,
    toContentEntityReferences,
} from '@app/common/features/page-interactions/types'
import { getAnnotationReferenceContentIds } from '@app/common/features/annotations/util/reference-content-ids'
import {
    isUuidString,
    mapImageContentIdDeterministic,
} from '@app/common/features/page-interactions/id-policy'
import { DEFAULT_HIGHLIGHT_COLORS } from '@app/common/features/users/types'
import { getAnonymousUserColor } from '@/features/ui-theme/user-colors'
import { arrayBufferToBase64 } from '@app/common/utils/blob-utils'
import { generateUUID } from '@app/common/utils/generate-uuid'
import type { JSONContent } from '@tiptap/core'
import type {
    PdfTextMarkupStyle,
    PdfToolbarControls,
    PdfToolbarTool,
    ViewerBackendRenderProps,
} from '../../../types'
import {
    registerViewerAnnotationIntegration,
    type ViewerRenderSelectorResult,
    type ViewerAnnotationIntegration,
    unregisterViewerAnnotationIntegration,
} from '../../../annotation-integration'
import {
    buildEmbedPdfAnnotationsFromMemexSelector,
    buildEmbedPdfHighlightAnnotationsFromMemexSelector,
    buildMemexPdfTextSelectorFromEmbedPdfSelection,
    getPdfExternalId,
    getPdfTextSelectorMarkupType,
    nativeAnnotationToSelectors,
    type EmbedPdfTextSelectionData,
} from '../embedpdf-annotations'
import type { PdfViewerDocument } from '../resolve'
import { locateTextChunkInPdf } from '../text-chunk-location'
import {
    buildPdfUnsavedReference,
    getPdfSelectorTargetContentId,
} from '../unsaved-reference'
import { readPdfNativeMenuPreference } from '../../../storage/pdf-native-menu-preference'
import { useLogic } from '@/features/core/logic/use-logic'
import { createPdfDocumentPagePart } from '../page-part'
import {
    PdfDocumentRendererLogic,
    type PdfRendererViewerActions,
    type PdfViewerEvent,
} from '../renderer-logic'

type PdfDocumentRendererProps = ViewerBackendRenderProps<
    PdfContentEntity,
    PdfViewerDocument
>

const PDF_ZOOM_MIN_PERCENT = 25
const PDF_ZOOM_MAX_PERCENT = 400
const PDF_ZOOM_DEFAULT_PERCENT = 100
const PDF_CANVAS_MAX_DIMENSION = 4096
const PDF_CANVAS_MAX_PIXELS = PDF_CANVAS_MAX_DIMENSION ** 2
const PDF_DISABLED_CATEGORIES = ['redaction', 'form']
const PDF_HIDDEN_ANNOTATION_UI_COMMAND_IDS = [
    'annotation:add-replace-text',
    'annotation:add-comment',
    'annotation:add-callout',
    'annotation:add-ink-highlighter',
    'capture:screenshot',
]
const PDF_MEMEX_SELECTION_COMMAND_IDS = {
    highlight: 'memex:selection:highlight',
    note: 'memex:selection:note',
    ai: 'memex:selection:ai',
    style: 'memex:selection:style',
    delete: 'memex:selection:delete',
} as const
const PDF_MEMEX_SELECTION_MENU_ITEM_IDS = {
    highlight: 'memex-selection-highlight',
    note: 'memex-selection-note',
    ai: 'memex-selection-ai',
    style: 'memex-selection-style',
    delete: 'memex-selection-delete',
} as const
const PDF_MEMEX_SELECTION_ICONS = {
    highlight: 'highlights',
    note: 'commentEmpty',
    ai: 'commentEmpty',
    style: 'filterIcon',
    delete: 'trash',
} as const
const PDF_NATIVE_ANNOTATION_DELETE_COMMAND_IDS = {
    single: 'annotation:delete-selected',
    multiple: 'annotation:delete-all-selected',
} as const
registerIcons({
    highlights: {
        viewBox: '0 0 24 24',
        paths: [
            {
                d: 'M6.66667 2.58594C4.77969 2.58594 3.25 4.11563 3.25 6.0026V7.33594C3.25 9.22291 4.77969 10.7526 6.66667 10.7526H17.3333C19.2203 10.7526 20.75 9.22291 20.75 7.33594V6.0026C20.75 4.11563 19.2203 2.58594 17.3333 2.58594H6.66667ZM4.75 6.0026C4.75 4.94406 5.60812 4.08594 6.66667 4.08594H17.3333C18.3919 4.08594 19.25 4.94406 19.25 6.0026V7.33594C19.25 8.39448 18.3919 9.2526 17.3333 9.2526H6.66667C5.60812 9.2526 4.75 8.39448 4.75 7.33594V6.0026ZM6.66667 13.2526C4.77969 13.2526 3.25 14.7823 3.25 16.6693V18.0026C3.25 19.8896 4.7797 21.4193 6.66667 21.4193H12C13.887 21.4193 15.4167 19.8896 15.4167 18.0026V16.6693C15.4167 14.7823 13.887 13.2526 12 13.2526H6.66667ZM4.75 16.6693C4.75 15.6107 5.60812 14.7526 6.66667 14.7526H12C13.0585 14.7526 13.9167 15.6107 13.9167 16.6693V18.0026C13.9167 19.0611 13.0585 19.9193 12 19.9193H6.66667C5.60812 19.9193 4.75 19.0611 4.75 18.0026V16.6693Z',
                fill: 'primary',
            },
        ],
    },
    commentEmpty: {
        viewBox: '0 0 32 32',
        paths: [
            {
                d: 'M17.5 16C17.5 16.2967 17.412 16.5867 17.2472 16.8334C17.0824 17.0801 16.8481 17.2723 16.574 17.3859C16.2999 17.4994 15.9983 17.5291 15.7074 17.4712C15.4164 17.4133 15.1491 17.2705 14.9393 17.0607C14.7296 16.8509 14.5867 16.5836 14.5288 16.2927C14.4709 16.0017 14.5006 15.7001 14.6142 15.426C14.7277 15.1519 14.92 14.9177 15.1666 14.7528C15.4133 14.588 15.7033 14.5 16 14.5C16.3978 14.5 16.7794 14.6581 17.0607 14.9394C17.342 15.2207 17.5 15.6022 17.5 16ZM10.5 14.5C10.2033 14.5 9.91332 14.588 9.66664 14.7528C9.41997 14.9177 9.22771 15.1519 9.11418 15.426C9.00065 15.7001 8.97094 16.0017 9.02882 16.2927C9.0867 16.5836 9.22956 16.8509 9.43934 17.0607C9.64912 17.2705 9.91639 17.4133 10.2074 17.4712C10.4983 17.5291 10.7999 17.4994 11.074 17.3859C11.3481 17.2723 11.5824 17.0801 11.7472 16.8334C11.912 16.5867 12 16.2967 12 16C12 15.6022 11.842 15.2207 11.5607 14.9394C11.2794 14.6581 10.8978 14.5 10.5 14.5ZM21.5 14.5C21.2033 14.5 20.9133 14.588 20.6666 14.7528C20.42 14.9177 20.2277 15.1519 20.1142 15.426C20.0007 15.7001 19.9709 16.0017 20.0288 16.2927C20.0867 16.5836 20.2296 16.8509 20.4393 17.0607C20.6491 17.2705 20.9164 17.4133 21.2074 17.4712C21.4983 17.5291 21.7999 17.4994 22.074 17.3859C22.3481 17.2723 22.5824 17.0801 22.7472 16.8334C22.912 16.5867 23 16.2967 23 16C23 15.6022 22.842 15.2207 22.5607 14.9394C22.2794 14.6581 21.8978 14.5 21.5 14.5ZM29 16C29.0005 18.2445 28.4199 20.4508 27.3147 22.4042C26.2095 24.3577 24.6174 25.9917 22.6934 27.1473C20.7693 28.3029 18.5788 28.9407 16.3352 28.9986C14.0915 29.0564 11.8711 28.5324 9.89 27.4775L5.63375 28.8963C5.28136 29.0138 4.9032 29.0309 4.54166 28.9455C4.18012 28.8602 3.84948 28.6759 3.58681 28.4132C3.32414 28.1506 3.13982 27.8199 3.0545 27.4584C2.96918 27.0968 2.98623 26.7187 3.10375 26.3663L4.5225 22.11C3.59519 20.3666 3.07725 18.4348 3.008 16.4613C2.93875 14.4877 3.32001 12.5244 4.12284 10.7202C4.92567 8.91604 6.12897 7.31847 7.6414 6.04878C9.15383 4.77909 10.9356 3.87063 12.8516 3.39238C14.7675 2.91413 16.7672 2.87865 18.699 3.28862C20.6307 3.6986 22.4436 4.54327 24.0001 5.7585C25.5566 6.97374 26.8158 8.52761 27.6822 10.3022C28.5485 12.0767 28.9992 14.0253 29 16ZM27 16C26.9995 14.3127 26.6109 12.6481 25.8641 11.135C25.1174 9.62186 24.0325 8.30083 22.6935 7.27408C21.3545 6.24733 19.7973 5.54238 18.1422 5.21377C16.4872 4.88517 14.7787 4.94171 13.149 5.37904C11.5194 5.81636 10.0121 6.62274 8.74394 7.73578C7.47577 8.84882 6.48065 10.2387 5.83558 11.7979C5.1905 13.357 4.91277 15.0437 5.02387 16.7274C5.13496 18.4111 5.63191 20.0466 6.47625 21.5075C6.54712 21.6302 6.59112 21.7665 6.60534 21.9074C6.61956 22.0484 6.60368 22.1907 6.55875 22.325L5 27L9.675 25.4413C9.77683 25.4066 9.88367 25.3888 9.99125 25.3888C10.1669 25.3891 10.3393 25.4357 10.4912 25.5238C12.1635 26.4913 14.0611 27.0013 15.9931 27.0026C17.925 27.0038 19.8232 26.4961 21.4967 25.5307C23.1702 24.5653 24.5599 23.1762 25.526 21.5031C26.492 19.83 27.0004 17.932 27 16Z',
                fill: 'primary',
            },
        ],
    },
    filterIcon: {
        viewBox: '0 0 24 24',
        paths: [
            {
                d: 'M7.5 3.25C5.15279 3.25 3.25 5.15279 3.25 7.5C3.25 9.84721 5.15279 11.75 7.5 11.75C9.5913 11.75 11.3298 10.2395 11.684 8.25H20C20.4142 8.25 20.75 7.91421 20.75 7.5C20.75 7.08579 20.4142 6.75 20 6.75H11.684C11.3298 4.76049 9.5913 3.25 7.5 3.25ZM10.25 7.5C10.25 5.98122 9.01878 4.75 7.5 4.75C5.98122 4.75 4.75 5.98122 4.75 7.5C4.75 9.01878 5.98122 10.25 7.5 10.25C9.01878 10.25 10.25 9.01878 10.25 7.5ZM4.25 18C4.25 17.5858 4.58579 17.25 5 17.25L20 17.25C20.4142 17.25 20.75 17.5858 20.75 18C20.75 18.4142 20.4142 18.75 20 18.75L5 18.75C4.58579 18.75 4.25 18.4142 4.25 18Z',
                fill: 'primary',
            },
        ],
    },
    removeX: {
        viewBox: '0 0 24 24',
        paths: [
            {
                d: 'M19.5303 5.53033C19.8232 5.23744 19.8232 4.76256 19.5303 4.46967C19.2374 4.17678 18.7626 4.17678 18.4697 4.46967L12 10.9393L5.53033 4.46967C5.23744 4.17678 4.76256 4.17678 4.46967 4.46967C4.17678 4.76256 4.17678 5.23744 4.46967 5.53033L10.9393 12L4.46967 18.4697C4.17678 18.7626 4.17678 19.2374 4.46967 19.5303C4.76256 19.8232 5.23744 19.8232 5.53033 19.5303L12 13.0607L18.4697 19.5303C18.7626 19.8232 19.2374 19.8232 19.5303 19.5303C19.8232 19.2374 19.8232 18.7626 19.5303 18.4697L13.0607 12L19.5303 5.53033Z',
                fill: 'primary',
            },
        ],
    },
})
const PDF_ANNOTATION_TOOL_IDS = [
    'highlight',
    'underline',
    'strikeout',
    'squiggly',
    'ink',
    'inkHighlighter',
    'textComment',
    'freeText',
]
const PDF_SHAPE_TOOL_IDS = [
    'square',
    'circle',
    'line',
    'lineArrow',
    'polyline',
    'polygon',
]
const PDF_COLORABLE_TOOL_IDS = [
    ...PDF_ANNOTATION_TOOL_IDS,
    ...PDF_SHAPE_TOOL_IDS,
]
const PDF_INSERT_TOOL_IDS = new Set([
    'insertText',
    'replaceText',
    'freeTextCallout',
    'stamp',
    'link',
])
const PDF_ANNOTATION_HISTORY_TOPIC = 'annotations'
const PDF_IMAGE_SELECTION_STROKE_WIDTH = 4
const PDF_IMAGE_SELECTION_OPACITY = 0.5
const PDF_TRANSPARENT_ANNOTATION_FILL = 'transparent'
const PDF_NATIVE_MENU_BAR_TOOLBAR_PLACEMENT = 'top'
const PDF_NATIVE_MENU_BAR_TOOLBAR_SLOT = 'main'
const PDF_NATIVE_MENU_BAR_QUERY_PARAM = 'showEmbedPdfNativeMenuBar'
const PDF_SHOW_EMBEDPDF_NATIVE_MENU_BAR = false
const PDF_LINK_CLICK_MAX_MOVEMENT_PX = 3
type PdfCanvasOutputScale = {
    sx: number
    sy: number
    transform?: [number, 0, 0, number, 0, 0]
}

type PdfViewportPoint = {
    x: number
    y: number
}

type PdfViewportRect = {
    left: number
    top: number
    width: number
    height: number
}

type PdfRect = {
    left: number
    right: number
    bottom: number
    top: number
}

type PdfViewportLike = {
    convertToPdfPoint(x: number, y: number): [number, number]
    convertToViewportPoint(x: number, y: number): [number, number]
}

type ManualImageSelectionMoveLock = {
    width: number
    height: number
    pointerOffset: PdfViewportPoint
}

type PdfImageSelectionTarget = {
    targetElement: HTMLElement
    cleanup?: () => void
}

type PdfDrawingScrollLockSnapshot = {
    element: HTMLElement
    overflowY: string
    overscrollBehavior: string
    touchAction: string
    hadLockAttribute: boolean
}

type EmbedPdfGeometryRect = {
    origin: {
        x: number
        y: number
    }
    size: {
        width: number
        height: number
    }
}

type ActiveEmbedPdfTextSelection = {
    selectionId: string
    documentId: string
}

type EmbedPdfPinchZoomState = {
    documentId: string
    startDistance: number
    startZoom: number
    previousCenter: { x: number; y: number }
}

type CachedEmbedPdfTextSelection = {
    documentId: string
    data: EmbedPdfTextSelectionData
}

type EmbedPdfRectangleAnnotation = Extract<
    PdfAnnotationObject,
    { type: PdfAnnotationSubtype.SQUARE }
>

type EmbedPdfNavigableLinkAnnotation = PdfLinkAnnoObject & {
    target: NonNullable<PdfLinkAnnoObject['target']>
}

type PdfSelectionClientRect = {
    x: number
    y: number
    top: number
    right: number
    bottom: number
    left: number
    width: number
    height: number
}

type PendingEmbedPdfImageSelection = {
    selectionId: string
    documentId: string
    annotation: PdfAnnotationObject
    hasBeenSelected?: boolean
}

type SelectedEmbedPdfSelectorColorTarget = {
    selector: ImageSelectorEntity | DrawingSelectorEntity | TextSelectorEntity
    selectorId: string
    annotation: PdfAnnotationObject
    colorValue: string
}

type PdfSelectorColorMenuState = {
    documentId: string
    rect: PdfSelectionClientRect
    colorValue: string
} & (
    | {
          kind: 'selector'
          selectorId: string
      }
    | {
          kind: 'selection'
          selectionId: string
      }
)

type EmbedPdfHighlightAnnotationDraft = ReturnType<
    typeof buildEmbedPdfAnnotationsFromMemexSelector
>[number]

type EmbedPdfAnnotationCreator = {
    forDocument(documentId: string): {
        getAnnotationById(id: string): unknown
        createAnnotation(
            pageIndex: number,
            annotation: EmbedPdfHighlightAnnotationDraft,
        ): void
        updateAnnotations(
            annotations: Array<{
                pageIndex: number
                id: string
                patch: Partial<PdfAnnotationObject>
            }>,
        ): void
    }
}

type EmbedPdfAnnotationSelectionReader = {
    getSelectedAnnotations(): Array<TrackedAnnotation<PdfAnnotationObject>>
    getAnnotations(): Array<TrackedAnnotation<PdfAnnotationObject>>
    updateAnnotations(
        annotations: Array<{
            pageIndex: number
            id: string
            patch: Partial<PdfAnnotationObject>
        }>,
    ): void
    deleteAnnotations(
        annotations: Array<{
            pageIndex: number
            id: string
        }>,
        documentId?: string,
    ): void
}

type EmbedPdfAnnotationScroller = {
    getAnnotations(): Array<TrackedAnnotation<PdfAnnotationObject>>
    selectAnnotation?: (pageIndex: number, annotationId: string) => void
}

type PendingEmbedPdfTextMarkupRecolor = {
    selectorId: string
    annotationIds: Set<string>
}

type PendingEmbedPdfAnnotationAppearancePatch = {
    color?: string
    textMarkupStyle?: PdfTextMarkupStyle
}

type PendingEmbedPdfNativeTextSelectionAction = {
    selectionId: string
    documentId: string
    openEditor?: boolean
    addToActiveEditor?: boolean
    addToAi?: boolean
    shiftKey?: boolean
}

type PdfSelectorDeletionContext = {
    globalState: {
        contentEntities: Record<string, ContentEntity>
    }
    globalLogic: {
        state: {
            contentEntities: Record<string, ContentEntity>
            referencesByContentEntityId: Record<
                string,
                { contentEntityIds: ContentEntityReference[]; tagIds: string[] }
            >
        }
        removeViewerSelectorFromCache(selectorId: string): void
    }
    bgModules: {
        pageInteractions: {
            deleteSelector(params: { selectorContentId: string }): Promise<void>
        }
    }
    events: {
        emitDetached(event: { type: 'rerenderHighlights' }): void
    }
}

type EmbedPdfImageSnapshot = {
    bytesBase64: string
    dataUrl: string
    mimeType: string
    width: number
    height: number
}

function getEmbedPdfCapability<TCapability>(
    registry: PluginRegistry | null,
    pluginId: string,
): TCapability | null {
    const plugin = registry?.getPlugin(pluginId)
    return plugin?.provides?.() as TCapability | null
}

function getEmbedPdfActiveDocumentId(params: {
    documentManager?: DocumentManagerCapability | null
}): string | null {
    const activeDocumentId = params.documentManager?.getActiveDocumentId()
    if (activeDocumentId) {
        return activeDocumentId
    }

    const loadedDocument = params.documentManager
        ?.getOpenDocuments()
        .find((documentState) => documentState.status === 'loaded')
    if (loadedDocument?.id) {
        return loadedDocument.id
    }

    return params.documentManager?.getOpenDocuments()[0]?.id ?? null
}

export function shouldShowEmbedPdfNativeMenuBar(): boolean {
    if (PDF_SHOW_EMBEDPDF_NATIVE_MENU_BAR) {
        return true
    }

    if (typeof window === 'undefined') {
        return false
    }

    try {
        const searchParams = new URLSearchParams(window.location.search)
        if (searchParams.get(PDF_NATIVE_MENU_BAR_QUERY_PARAM) === '1') {
            return true
        }

        return readPdfNativeMenuPreference(window)
    } catch {
        return false
    }
}

function closeEmbedPdfNativeMenuBarForDocument(params: {
    documentId: string
    ui: UICapability | null
}): void {
    params.ui
        ?.forDocument(params.documentId)
        .closeToolbarSlot(
            PDF_NATIVE_MENU_BAR_TOOLBAR_PLACEMENT,
            PDF_NATIVE_MENU_BAR_TOOLBAR_SLOT,
        )
}

// EmbedPDF's default page counter sits 1.5rem above the viewer's bottom edge.
const EMBED_PDF_PAGE_CONTROLS_OVERLAY_ID = 'page-controls'
const EMBED_PDF_PAGE_CONTROLS_DEFAULT_OFFSET = '1.5rem'

/** Lifts EmbedPDF's page counter above a bar that covers the bottom edge. */
function liftEmbedPdfPageControls(
    registry: PluginRegistry | null,
    bottomInset: string,
): void {
    const ui = getEmbedPdfCapability<UICapability>(registry, 'ui')
    const overlay =
        ui?.getSchema().overlays?.[EMBED_PDF_PAGE_CONTROLS_OVERLAY_ID]
    if (!ui || !overlay) {
        return
    }
    ui.mergeSchema({
        overlays: {
            [EMBED_PDF_PAGE_CONTROLS_OVERLAY_ID]: {
                ...overlay,
                position: {
                    ...overlay.position,
                    offset: {
                        ...overlay.position.offset,
                        bottom: `calc(${EMBED_PDF_PAGE_CONTROLS_DEFAULT_OFFSET} + ${bottomInset})`,
                    },
                },
            },
        },
    })
}

export function hideEmbedPdfNativeMenuBar(
    registry: PluginRegistry | null,
): void {
    const ui = getEmbedPdfCapability<UICapability>(registry, 'ui')
    const documentManager = getEmbedPdfCapability<DocumentManagerCapability>(
        registry,
        'document-manager',
    )
    const documentIds = new Set(
        documentManager
            ?.getOpenDocuments()
            .map((documentState) => documentState.id),
    )
    const activeDocumentId = getEmbedPdfActiveDocumentId({ documentManager })
    if (activeDocumentId) {
        documentIds.add(activeDocumentId)
    }

    for (const documentId of documentIds) {
        closeEmbedPdfNativeMenuBarForDocument({ documentId, ui })
    }
}

function getHighlightColorValue(params: {
    color?: number
    userId?: string | null
    context: PdfDocumentRendererProps['context']
}): string {
    const colorId = params.color ?? 1
    const userId = params.userId?.trim()
    const currentUserId = params.context.globalLogic.state.user?.id?.trim()
    if (colorId === 1 && userId && userId !== currentUserId) {
        return (
            params.context.globalLogic.state.publicUserProfilesById?.[userId]
                ?.color ?? getAnonymousUserColor(userId)
        )
    }

    const colors =
        params.context.globalLogic.plugins.settings.state.settings
            ?.highlightColors.config.colors ?? DEFAULT_HIGHLIGHT_COLORS
    const colorsArray = Array.isArray(colors)
        ? colors
        : Object.values(
              colors as Record<
                  string,
                  { id: string; label: string; value: string }
              >,
          )

    return (
        colorsArray.find((color) => Number(color.id) === colorId)?.value ??
        DEFAULT_HIGHLIGHT_COLORS[1].value
    )
}

function buildPdfTextSelectionReferenceNote(selectorId: string): JSONContent {
    return {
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
}

async function savePdfSelectorReferenceAnnotation(params: {
    selector: PersistedEmbedPdfSelector
    context: PdfDocumentRendererProps['context']
}): Promise<void> {
    const noteId =
        await params.context.globalLogic.generateContentId('annotation')
    await params.context.globalLogic.saveNoteToPage(
        buildPdfTextSelectionReferenceNote(params.selector.id),
        params.selector.target_id,
        noteId,
        false,
    )
}

function cacheEmbedPdfSelectorReference(params: {
    selector: PersistedEmbedPdfSelector
    imageEntity?: ImageContentEntity | null
    context: PdfDocumentRendererProps['context']
}): void {
    params.context.globalLogic.addContentEntitiesToCache(
        params.imageEntity
            ? [params.selector, params.imageEntity]
            : [params.selector],
    )
    params.context.globalLogic.mergeReferencesByContentEntityId({
        [params.selector.target_id]: {
            contentEntityIds: toContentEntityReferences([params.selector.id]),
            tagIds: [],
        },
    })
}

function isRectLikeAnnotation(
    annotation: PdfAnnotationObject,
): annotation is EmbedPdfRectangleAnnotation {
    return annotation.type === PdfAnnotationSubtype.SQUARE
}

function isPaintedPdfAnnotation(annotation: PdfAnnotationObject): boolean {
    return (
        annotation.type === PdfAnnotationSubtype.HIGHLIGHT ||
        annotation.type === PdfAnnotationSubtype.UNDERLINE ||
        annotation.type === PdfAnnotationSubtype.STRIKEOUT ||
        annotation.type === PdfAnnotationSubtype.SQUIGGLY ||
        annotation.type === PdfAnnotationSubtype.SQUARE ||
        annotation.type === PdfAnnotationSubtype.CIRCLE ||
        annotation.type === PdfAnnotationSubtype.LINE ||
        annotation.type === PdfAnnotationSubtype.POLYLINE ||
        annotation.type === PdfAnnotationSubtype.POLYGON ||
        annotation.type === PdfAnnotationSubtype.INK ||
        annotation.type === PdfAnnotationSubtype.FREETEXT ||
        annotation.type === PdfAnnotationSubtype.TEXT ||
        annotation.type === PdfAnnotationSubtype.STAMP
    )
}

function getAnnotationMemexSelectorId(
    annotation: PdfAnnotationObject,
): string | null {
    const custom =
        annotation.custom != null && typeof annotation.custom === 'object'
            ? (annotation.custom as { memexSelectorId?: unknown })
            : null
    return typeof custom?.memexSelectorId === 'string'
        ? custom.memexSelectorId
        : null
}

function getTextMarkupSelectorIdFromAnnotationId(
    annotationId: string,
): string | null {
    const match = /^(.*):(\d+):(\d+)$/.exec(annotationId)
    return match != null ? match[1] : null
}

function getPdfAnnotationSelectorId(annotation: PdfAnnotationObject): string {
    return getAnnotationMemexSelectorId(annotation) ?? annotation.id
}

function getEmbedPdfNotesForSelector(params: {
    selectorId: string
    context: PdfDocumentRendererProps['context']
}): AnnotationEntity[] {
    const { contentEntities = {}, referencesByContentEntityId = {} } =
        params.context.globalLogic.state

    return Object.values(contentEntities).filter(
        (entity): entity is AnnotationEntity =>
            entity?.type === 'annotation' &&
            getAnnotationReferenceContentIds({
                annotationContent: entity.content,
                relatedContentIds: getContentEntityReferenceIds(
                    referencesByContentEntityId[entity.id]?.contentEntityIds,
                ),
            }).includes(params.selectorId),
    )
}

function isCurrentUserNote(params: {
    annotation: AnnotationEntity
    context: PdfDocumentRendererProps['context']
}): boolean {
    const currentUserId = params.context.globalLogic.state.user?.id
    return (
        params.annotation.user_id == null ||
        params.annotation.user_id === currentUserId
    )
}

function getCurrentUserNotesForEmbedPdfSelector(params: {
    selectorId: string
    context: PdfDocumentRendererProps['context']
}): AnnotationEntity[] {
    return getEmbedPdfNotesForSelector(params).filter((annotation) =>
        isCurrentUserNote({ annotation, context: params.context }),
    )
}

function doesEmbedPdfSelectorBelongToCurrentUserNote(params: {
    selectorId: string
    context: PdfDocumentRendererProps['context']
}): boolean {
    return getCurrentUserNotesForEmbedPdfSelector(params).length > 0
}

function doSelectedEmbedPdfAnnotationsBelongToCurrentUserNotes(params: {
    annotation: EmbedPdfAnnotationSelectionReader
    context: PdfDocumentRendererProps['context']
}): boolean {
    const contentEntities = params.context.globalLogic.state.contentEntities
    const selectorIds = getSelectedMemexPdfSelectorIds({
        annotation: params.annotation,
        contentEntities,
    })

    return (
        selectorIds.length > 0 &&
        selectorIds.every((selectorId) =>
            doesEmbedPdfSelectorBelongToCurrentUserNote({
                selectorId,
                context: params.context,
            }),
        )
    )
}

const PDF_NOTE_REFERENCE_NODE_TYPES = new Set([
    'memex-reference',
    'memex-inline-reference',
    'memex-block-reference',
])
const PDF_NOTE_REFERENCE_ATTR_KEYS = [
    'contentId',
    'content_id',
    'selectorId',
    'selector_id',
    'imageId',
    'image_id',
] as const
const PDF_NOTE_STRUCTURAL_NODE_TYPES = new Set([
    'doc',
    'paragraph',
    'hardBreak',
    'bulletList',
    'orderedList',
    'listItem',
    'blockquote',
])

function doesEmbedPdfNoteOnlyContainSelectedSelectorReferences(params: {
    note: JSONContent
    selectorIds: Set<string>
}): boolean {
    let hasSelectedSelectorReference = false

    const containsOnlySelectedSelectorReferences = (
        node: JSONContent,
    ): boolean => {
        if (PDF_NOTE_REFERENCE_NODE_TYPES.has(node.type ?? '')) {
            const attrs = node.attrs as Record<string, unknown> | undefined
            const referenceIds = PDF_NOTE_REFERENCE_ATTR_KEYS.flatMap((key) => {
                const value = attrs?.[key]
                return typeof value === 'string' ? [value] : []
            })
            if (
                referenceIds.length === 0 ||
                !referenceIds.every((referenceId) =>
                    params.selectorIds.has(referenceId),
                )
            ) {
                return false
            }

            hasSelectedSelectorReference = true
            return true
        }

        if (node.type === 'text') {
            return !node.text?.trim()
        }

        if (node.type && !PDF_NOTE_STRUCTURAL_NODE_TYPES.has(node.type)) {
            return false
        }

        return (
            node.content?.every(containsOnlySelectedSelectorReferences) ?? true
        )
    }

    return (
        containsOnlySelectedSelectorReferences(params.note) &&
        hasSelectedSelectorReference
    )
}

function removeEmbedPdfSelectorReferencesFromNote(params: {
    note: JSONContent
    selectorIds: Set<string>
}): JSONContent {
    const removeReferences = (node: JSONContent): JSONContent | null => {
        const attrs = node.attrs as Record<string, unknown> | undefined
        const isRemovedReference =
            PDF_NOTE_REFERENCE_NODE_TYPES.has(node.type ?? '') &&
            PDF_NOTE_REFERENCE_ATTR_KEYS.some(
                (key) =>
                    typeof attrs?.[key] === 'string' &&
                    params.selectorIds.has(attrs[key]),
            )
        if (isRemovedReference) {
            return null
        }

        if (!node.content) {
            return node
        }

        return {
            ...node,
            content: node.content.flatMap((child) => {
                const updatedChild = removeReferences(child)
                return updatedChild ? [updatedChild] : []
            }),
        }
    }

    return removeReferences(params.note) ?? { type: 'doc', content: [] }
}

function getPdfAnnotationSelectorIdForPersistence(
    annotation: PdfAnnotationObject,
): string {
    const memexSelectorId = getAnnotationMemexSelectorId(annotation)
    if (memexSelectorId) {
        return memexSelectorId
    }

    if (isUuidString(annotation.id)) {
        return annotation.id
    }

    return generateUUID()
}

export function shouldPersistEmbedPdfAnnotationEvent(event: {
    type: string
    committed?: boolean
    annotation?: PdfAnnotationObject
}): boolean {
    return (
        (event.type === 'create' || event.type === 'update') &&
        event.committed === true &&
        !!event.annotation &&
        !getAnnotationMemexSelectorId(event.annotation) &&
        isPaintedPdfAnnotation(event.annotation)
    )
}

export function shouldConfirmEmbedPdfAnnotationBeforePersistence(params: {
    annotation: PdfAnnotationObject
    documentId: string
    confirmTextMarkupAnnotations?: boolean
    pendingNativeTextSelectionAction?: PendingEmbedPdfNativeTextSelectionAction | null
    existingEntity?: ContentEntity
}): boolean {
    if (isRectLikeAnnotation(params.annotation)) {
        return !(
            params.existingEntity?.type === 'selector' &&
            params.existingEntity.selector_type === 'image'
        )
    }

    if (
        !params.confirmTextMarkupAnnotations ||
        !isTextMarkupAnnotation(params.annotation) ||
        params.pendingNativeTextSelectionAction?.documentId ===
            params.documentId
    ) {
        return false
    }

    return !(
        params.existingEntity?.type === 'selector' &&
        params.existingEntity.selector_type === 'text_selector'
    )
}

function isEditableKeyboardEventTarget(event: KeyboardEvent): boolean {
    const path = event.composedPath()
    return path.some((node) => {
        if (!(node instanceof HTMLElement)) {
            return false
        }

        const tagName = node.tagName.toLowerCase()
        return (
            tagName === 'textarea' ||
            tagName === 'select' ||
            tagName === 'input' ||
            node.isContentEditable ||
            node.closest('[contenteditable="true"]') != null ||
            node.closest('[contenteditable=""]') != null ||
            node.closest('.memex-editor-wrapper') != null
        )
    })
}

function removePdfSelectorFromViewerState(params: {
    context: PdfSelectorDeletionContext
    selectorId: string
}): void {
    params.context.globalLogic.removeViewerSelectorFromCache(params.selectorId)
}

export function getSelectedMemexPdfSelectorIds(params: {
    annotation: Pick<
        EmbedPdfAnnotationSelectionReader,
        'getSelectedAnnotations'
    >
    contentEntities: Record<string, ContentEntity | undefined>
}): string[] {
    const selectedSelectorIds = getSelectedMemexPdfSelectorTargets(params).map(
        (target) => target.selectorId,
    )

    return [...new Set(selectedSelectorIds)]
}

export function getSelectedMemexPdfSelectorTargets(params: {
    annotation: Pick<
        EmbedPdfAnnotationSelectionReader,
        'getSelectedAnnotations'
    >
    contentEntities: Record<string, ContentEntity | undefined>
}): Array<{ selectorId: string; annotation: PdfAnnotationObject }> {
    return params.annotation
        .getSelectedAnnotations()
        .flatMap((selectedAnnotation) => {
            const target = getMemexPdfSelectorTarget({
                annotation: selectedAnnotation.object,
                contentEntities: params.contentEntities,
            })

            return target ? [target] : []
        })
}

function getMemexPdfSelectorTarget(params: {
    annotation: PdfAnnotationObject
    contentEntities: Record<string, ContentEntity | undefined>
}): { selectorId: string; annotation: PdfAnnotationObject } | null {
    const selectorId = getPdfAnnotationSelectorId(params.annotation)
    const entity = params.contentEntities[selectorId]
    if (entity?.type === 'selector') {
        return {
            selectorId,
            annotation: params.annotation,
        }
    }

    const memexSelectorId = getAnnotationMemexSelectorId(params.annotation)
    if (memexSelectorId) {
        return {
            selectorId: memexSelectorId,
            annotation: params.annotation,
        }
    }

    const parsedSelectorId = getTextMarkupSelectorIdFromAnnotationId(selectorId)
    const parsedSelector = parsedSelectorId
        ? params.contentEntities[parsedSelectorId]
        : undefined

    if (!parsedSelectorId || parsedSelector?.type !== 'selector') {
        return null
    }

    return {
        selectorId: parsedSelectorId,
        annotation: params.annotation,
    }
}

export async function deleteSelectedMemexPdfSelectors(params: {
    annotation: EmbedPdfAnnotationSelectionReader
    documentId: string
    context: PdfSelectorDeletionContext
}): Promise<boolean> {
    const selectorIds = getSelectedMemexPdfSelectorIds({
        annotation: params.annotation,
        contentEntities: {
            ...params.context.globalLogic.state.contentEntities,
            ...params.context.globalLogic.state.contentEntities,
        },
    })
    if (selectorIds.length === 0) {
        return false
    }

    const selectorIdSet = new Set(selectorIds)
    const annotationsToDelete = params.annotation
        .getAnnotations()
        .filter((annotation) =>
            selectorIdSet.has(getPdfAnnotationSelectorId(annotation.object)),
        )
        .map((annotation) => ({
            pageIndex: annotation.object.pageIndex,
            id: annotation.object.id,
        }))

    if (annotationsToDelete.length > 0) {
        params.annotation.deleteAnnotations(
            annotationsToDelete,
            params.documentId,
        )
    }

    for (const selectorId of selectorIds) {
        removePdfSelectorFromViewerState({
            context: params.context,
            selectorId,
        })
        await params.context.bgModules.pageInteractions.deleteSelector({
            selectorContentId: selectorId,
        })
    }

    params.context.events.emitDetached({ type: 'rerenderHighlights' })
    return true
}

function findEmbedPdfAnnotationForSelector(params: {
    annotation: EmbedPdfAnnotationScroller
    selectorId: string
}): TrackedAnnotation<PdfAnnotationObject> | null {
    return (
        params.annotation.getAnnotations().find((trackedAnnotation) => {
            const annotationId = getPdfAnnotationSelectorId(
                trackedAnnotation.object,
            )
            return (
                annotationId === params.selectorId ||
                getTextMarkupSelectorIdFromAnnotationId(annotationId) ===
                    params.selectorId
            )
        }) ?? null
    )
}

function executeEmbedPdfNativeAnnotationDelete(params: {
    registry: PluginRegistry | null
    documentId: string
    selectorId?: string
}): boolean {
    const annotation = getEmbedPdfCapability<AnnotationCapability>(
        params.registry,
        'annotation',
    )
    const commands = getEmbedPdfCapability<CommandsCapability>(
        params.registry,
        'commands',
    )
    if (!annotation || !commands) {
        return false
    }

    const annotationScope = annotation.forDocument(params.documentId)
    if (params.selectorId) {
        const matchedAnnotation = findEmbedPdfAnnotationForSelector({
            annotation: annotationScope,
            selectorId: params.selectorId,
        })
        if (!matchedAnnotation) {
            return false
        }
        annotationScope.selectAnnotation?.(
            matchedAnnotation.object.pageIndex,
            matchedAnnotation.object.id,
        )
    }

    const preferredCommandIds =
        annotationScope.getSelectedAnnotations().length > 1
            ? [
                  PDF_NATIVE_ANNOTATION_DELETE_COMMAND_IDS.multiple,
                  PDF_NATIVE_ANNOTATION_DELETE_COMMAND_IDS.single,
              ]
            : [
                  PDF_NATIVE_ANNOTATION_DELETE_COMMAND_IDS.single,
                  PDF_NATIVE_ANNOTATION_DELETE_COMMAND_IDS.multiple,
              ]
    const deleteCommandId = preferredCommandIds.find((commandId) => {
        try {
            commands.resolve(commandId)
            return true
        } catch {
            return false
        }
    })
    if (!deleteCommandId) {
        return false
    }

    commands.execute(deleteCommandId, params.documentId, 'api')
    return true
}

export function scrollEmbedPdfToSelector(params: {
    selector: SelectorEntity
    annotation: EmbedPdfAnnotationScroller
    scroll: Pick<ScrollCapability, 'scrollToPage'>
}): boolean {
    const matchedAnnotation = findEmbedPdfAnnotationForSelector({
        annotation: params.annotation,
        selectorId: params.selector.id,
    })

    if (matchedAnnotation) {
        params.annotation.selectAnnotation?.(
            matchedAnnotation.object.pageIndex,
            matchedAnnotation.object.id,
        )
        params.scroll.scrollToPage({
            pageNumber: matchedAnnotation.object.pageIndex + 1,
            pageCoordinates: matchedAnnotation.object.rect.origin,
            behavior: 'smooth',
            alignY: 10,
        })
        return true
    }

    const selectorAnnotations = buildEmbedPdfAnnotationsFromMemexSelector({
        selector: params.selector,
        colorValue: 'transparent',
    })
    const firstAnnotation = selectorAnnotations[0]
    if (!firstAnnotation) {
        return false
    }

    params.scroll.scrollToPage({
        pageNumber: firstAnnotation.pageIndex + 1,
        pageCoordinates: firstAnnotation.rect.origin,
        behavior: 'smooth',
        alignY: 10,
    })
    return true
}

export function getFocusedPdfSelectorColor(params: {
    colorValue: string
    colorUtils: PdfDocumentRendererProps['context']['uiCapabilities']['annotations']['colorUtils']
}): string {
    const rgb = params.colorUtils.parseRgb(params.colorValue)
    if (!rgb) {
        return params.colorValue
    }

    const [h, s, l] = params.colorUtils.rgbToHsl(rgb.r, rgb.g, rgb.b)
    const focusedSaturation = Math.min(100, s + 18)
    const focusedLightness = Math.max(0, l - 8)
    const [r, g, b] = params.colorUtils.hslToRgb(
        h,
        focusedSaturation,
        focusedLightness,
    )
    return `rgb(${r}, ${g}, ${b})`
}

export function syncFocusedEmbedPdfSelectorColors(params: {
    annotation: EmbedPdfAnnotationSelectionReader
    previousFocusedSelectorIds: Set<string>
    nextFocusedSelectorIds: Set<string>
    contentEntities: Record<string, ContentEntity | undefined>
    context: PdfDocumentRendererProps['context']
    colorUtils: PdfDocumentRendererProps['context']['uiCapabilities']['annotations']['colorUtils']
}): void {
    const selectorIdsToReset = [...params.previousFocusedSelectorIds].filter(
        (selectorId) => !params.nextFocusedSelectorIds.has(selectorId),
    )
    const selectorIdsToFocus = [...params.nextFocusedSelectorIds].filter(
        (selectorId) => !params.previousFocusedSelectorIds.has(selectorId),
    )

    for (const selectorId of selectorIdsToReset) {
        const selector = params.contentEntities[selectorId]
        if (selector?.type !== 'selector') {
            continue
        }
        const colorId = 'color' in selector ? selector.color : undefined
        updateEmbedPdfSelectorAnnotationsColor({
            annotation: params.annotation,
            selectorId,
            color: getHighlightColorValue({
                color: colorId,
                userId: selector.user_id,
                context: params.context,
            }),
        })
    }

    for (const selectorId of selectorIdsToFocus) {
        const selector = params.contentEntities[selectorId]
        if (selector?.type !== 'selector') {
            continue
        }
        const colorId = 'color' in selector ? selector.color : undefined
        updateEmbedPdfSelectorAnnotationsColor({
            annotation: params.annotation,
            selectorId,
            color: getFocusedPdfSelectorColor({
                colorValue: getHighlightColorValue({
                    color: colorId,
                    userId: selector.user_id,
                    context: params.context,
                }),
                colorUtils: params.colorUtils,
            }),
        })
    }
}

function getPdfAnnotationColorId(params: {
    annotation: PdfAnnotationObject
    context: PdfDocumentRendererProps['context']
}): number {
    const freeTextFontColor =
        params.annotation.type === PdfAnnotationSubtype.FREETEXT &&
        'fontColor' in params.annotation &&
        typeof params.annotation.fontColor === 'string'
            ? params.annotation.fontColor
            : undefined
    const colorValue =
        freeTextFontColor ??
        ('strokeColor' in params.annotation &&
        typeof params.annotation.strokeColor === 'string'
            ? params.annotation.strokeColor
            : 'color' in params.annotation &&
                typeof params.annotation.color === 'string'
              ? params.annotation.color
              : 'fontColor' in params.annotation &&
                  typeof params.annotation.fontColor === 'string'
                ? params.annotation.fontColor
                : undefined)
    if (!colorValue) {
        return 1
    }

    const colors =
        params.context.globalLogic.plugins.settings.state.settings
            ?.highlightColors.config.colors ?? DEFAULT_HIGHLIGHT_COLORS
    const colorsArray = Array.isArray(colors)
        ? colors
        : Object.values(
              colors as Record<
                  string,
                  { id: string; label: string; value: string }
              >,
          )
    const matchedColor = colorsArray.find(
        (color) => color.value.toLowerCase() === colorValue.toLowerCase(),
    )
    return matchedColor ? Number(matchedColor.id) : 1
}

function isTextMarkupAnnotation(annotation: PdfAnnotationObject): boolean {
    return (
        annotation.type === PdfAnnotationSubtype.HIGHLIGHT ||
        annotation.type === PdfAnnotationSubtype.UNDERLINE ||
        annotation.type === PdfAnnotationSubtype.STRIKEOUT ||
        annotation.type === PdfAnnotationSubtype.SQUIGGLY
    )
}

function getPdfTextMarkupType(
    annotation: PdfAnnotationObject,
): PdfTextMarkupStyle {
    if (annotation.type === PdfAnnotationSubtype.UNDERLINE) {
        return 'underline'
    }
    if (annotation.type === PdfAnnotationSubtype.STRIKEOUT) {
        return 'strikeout'
    }
    if (annotation.type === PdfAnnotationSubtype.SQUIGGLY) {
        return 'squiggly'
    }
    return 'highlight'
}

function getPdfTextMarkupSubtype(style: PdfTextMarkupStyle) {
    switch (style) {
        case 'underline':
            return PdfAnnotationSubtype.UNDERLINE
        case 'strikeout':
            return PdfAnnotationSubtype.STRIKEOUT
        case 'squiggly':
            return PdfAnnotationSubtype.SQUIGGLY
        case 'highlight':
            return PdfAnnotationSubtype.HIGHLIGHT
    }
}

function applyEmbedPdfAnnotationAppearancePatch(
    annotation: PdfAnnotationObject,
    patch?: PendingEmbedPdfAnnotationAppearancePatch,
): PdfAnnotationObject {
    if (!patch) {
        return annotation
    }

    let nextAnnotation = annotation
    if (patch.textMarkupStyle && isTextMarkupAnnotation(nextAnnotation)) {
        nextAnnotation = {
            ...nextAnnotation,
            type: getPdfTextMarkupSubtype(patch.textMarkupStyle),
        } as PdfAnnotationObject
    }
    if (patch.color) {
        nextAnnotation = {
            ...nextAnnotation,
            ...buildEmbedPdfAnnotationColorPatch(nextAnnotation, patch.color),
        } as PdfAnnotationObject
    }

    return nextAnnotation
}

function mergeEmbedPdfAnnotationAppearancePatch(
    existing: PendingEmbedPdfAnnotationAppearancePatch | undefined,
    patch: PendingEmbedPdfAnnotationAppearancePatch,
): PendingEmbedPdfAnnotationAppearancePatch {
    return {
        ...existing,
        ...patch,
    }
}

function getInkStrokesFromSelectors(selectors: Selector[]): PdfDrawingStroke[] {
    return selectors.flatMap((selector) => {
        if (selector.type !== 'InkSelector') {
            return []
        }
        return selector.strokes.map((stroke) => ({
            points: stroke.points,
            width: stroke.width,
        }))
    })
}

function getInkOpacityFromSelectors(selectors: Selector[]): number | undefined {
    const inkSelector = selectors.find(
        (selector): selector is Extract<Selector, { type: 'InkSelector' }> =>
            selector.type === 'InkSelector',
    )
    return typeof inkSelector?.opacity === 'number'
        ? inkSelector.opacity
        : undefined
}

async function blobToEmbedPdfImageSnapshot(
    blob: Blob,
): Promise<EmbedPdfImageSnapshot> {
    const bytesBase64 = arrayBufferToBase64(await blob.arrayBuffer())
    const mimeType = blob.type || 'image/png'
    const dataUrl = `data:${mimeType};base64,${bytesBase64}`
    const dimensions = await new Promise<{ width: number; height: number }>(
        (resolve) => {
            const image = new Image()
            image.onload = () => {
                resolve({
                    width: image.naturalWidth,
                    height: image.naturalHeight,
                })
            }
            image.onerror = () => resolve({ width: 0, height: 0 })
            image.src = dataUrl
        },
    )

    return {
        bytesBase64,
        dataUrl,
        mimeType,
        width: dimensions.width,
        height: dimensions.height,
    }
}

function getPdfAnnotationText(annotation: PdfAnnotationObject): string {
    const custom =
        annotation.custom != null && typeof annotation.custom === 'object'
            ? (annotation.custom as { text?: unknown })
            : null
    if (typeof custom?.text === 'string' && custom.text.trim().length > 0) {
        return custom.text.trim()
    }

    if (
        'contents' in annotation &&
        typeof annotation.contents === 'string' &&
        annotation.contents.trim().length > 0
    ) {
        return annotation.contents.trim()
    }

    if (
        'text' in annotation &&
        typeof annotation.text === 'string' &&
        annotation.text.trim().length > 0
    ) {
        return annotation.text.trim()
    }

    return ''
}

function getEmbedPdfTextLayerRoot(container: HTMLElement): ParentNode {
    const host = container.querySelector('embedpdf-container') as
        | (HTMLElement & { shadowRoot?: ShadowRoot | null })
        | null
    return host?.shadowRoot ?? container
}

function rectsIntersect(a: PdfSelectionClientRect, b: DOMRect): boolean {
    const left = a.left
    const top = a.top
    const right = a.right
    const bottom = a.bottom

    return left < b.right && right > b.left && top < b.bottom && bottom > b.top
}

function normalizeExtractedPdfText(text: string): string {
    return text.replace(/\s+/g, ' ').trim()
}

function getAnnotationTextMarkupRects(annotation: PdfAnnotationObject): Rect[] {
    return 'segmentRects' in annotation &&
        Array.isArray(annotation.segmentRects) &&
        annotation.segmentRects.length > 0
        ? annotation.segmentRects
        : [annotation.rect]
}

function pdfRectsIntersect(a: Rect, b: Rect): boolean {
    const aLeft = a.origin.x
    const aRight = a.origin.x + a.size.width
    const aTop = a.origin.y
    const aBottom = a.origin.y + a.size.height
    const bLeft = b.origin.x
    const bRight = b.origin.x + b.size.width
    const bTop = b.origin.y
    const bBottom = b.origin.y + b.size.height

    return aLeft < bRight && aRight > bLeft && aTop < bBottom && aBottom > bTop
}

export function doesEmbedPdfTextSelectionMatchAnnotation(params: {
    data: Pick<EmbedPdfTextSelectionData, 'formattedSelection'>
    annotation: PdfAnnotationObject
}): boolean {
    const annotationRects = getAnnotationTextMarkupRects(params.annotation)
    return params.data.formattedSelection.some(
        (selection) =>
            selection.pageIndex === params.annotation.pageIndex &&
            selection.segmentRects.some((selectionRect) =>
                annotationRects.some((annotationRect) =>
                    pdfRectsIntersect(selectionRect, annotationRect),
                ),
            ),
    )
}

export function getNativePdfTextSelectionFollowUp(params: {
    selector:
        | TextSelectorEntity
        | ImageSelectorEntity
        | DrawingSelectorEntity
        | null
    annotation: PdfAnnotationObject
    documentId: string
    pendingAction: PendingEmbedPdfNativeTextSelectionAction | null
    cachedSelection: CachedEmbedPdfTextSelection | null
}): {
    shouldSelectAnnotation: boolean
    shouldResetActiveTool: boolean
    shouldClearPendingAction: boolean
    followUp: 'reference' | null
} {
    if (!params.selector) {
        return {
            shouldSelectAnnotation: false,
            shouldResetActiveTool: false,
            shouldClearPendingAction: false,
            followUp: null,
        }
    }

    const isReferenceFollowUpRequested =
        !!params.pendingAction?.openEditor ||
        !!params.pendingAction?.addToActiveEditor ||
        !!params.pendingAction?.addToAi
    const isPendingReferenceActionForDocument =
        !!params.pendingAction &&
        params.pendingAction.documentId === params.documentId &&
        params.selector.selector_type === 'text_selector' &&
        isTextMarkupAnnotation(params.annotation) &&
        isReferenceFollowUpRequested
    const shouldOpenPendingAction =
        !!params.pendingAction &&
        params.pendingAction.documentId === params.documentId &&
        params.selector.selector_type === 'text_selector' &&
        isTextMarkupAnnotation(params.annotation) &&
        (isPendingReferenceActionForDocument ||
            doesEmbedPdfTextSelectionMatchAnnotation({
                data: params.cachedSelection?.data ?? {
                    formattedSelection: [],
                },
                annotation: params.annotation,
            }))

    if (!shouldOpenPendingAction) {
        return {
            shouldSelectAnnotation: true,
            shouldResetActiveTool: false,
            shouldClearPendingAction: false,
            followUp: null,
        }
    }

    const pendingAction = params.pendingAction!

    return {
        shouldSelectAnnotation: true,
        shouldResetActiveTool: true,
        shouldClearPendingAction: true,
        followUp: isReferenceFollowUpRequested ? 'reference' : null,
    }
}

export function clearEmbedPdfTextSelectionForTooltipTransition(params: {
    selection: Pick<SelectionCapability, 'forDocument'> | null
    documentId: string
    followUp: Pick<
        ReturnType<typeof getNativePdfTextSelectionFollowUp>,
        'shouldSelectAnnotation'
    >
}): void {
    if (!params.selection || !params.followUp.shouldSelectAnnotation) {
        return
    }

    params.selection.forDocument(params.documentId).clear()
}

function getEmbedPdfAnnotationTextFromSelectionData(params: {
    annotation: PdfAnnotationObject
    documentId: string
    cachedSelection: CachedEmbedPdfTextSelection | null
}): string {
    if (
        !params.cachedSelection ||
        params.cachedSelection.documentId !== params.documentId ||
        !params.cachedSelection.data.selectedText ||
        !isTextMarkupAnnotation(params.annotation) ||
        !doesEmbedPdfTextSelectionMatchAnnotation({
            data: params.cachedSelection.data,
            annotation: params.annotation,
        })
    ) {
        return ''
    }

    return params.cachedSelection.data.selectedText
}

async function getEmbedPdfAnnotationTextFromActiveSelection(params: {
    annotation: PdfAnnotationObject
    documentId: string
    selection: SelectionCapability | null
}): Promise<string> {
    if (!params.selection || !isTextMarkupAnnotation(params.annotation)) {
        return ''
    }

    try {
        const data = await readEmbedPdfTextSelectionData({
            selection: params.selection,
            documentId: params.documentId,
        })
        if (
            !data.selectedText ||
            !doesEmbedPdfTextSelectionMatchAnnotation({
                data,
                annotation: params.annotation,
            })
        ) {
            return ''
        }
        return data.selectedText
    } catch {
        return ''
    }
}

function getEmbedPdfAnnotationTextFromDom(params: {
    annotation: PdfAnnotationObject
    container: HTMLElement | null
    documentId: string
    scroll: ScrollCapability | null
    viewport: ViewportCapability | null
}): string {
    if (!params.container || !params.scroll || !params.viewport) {
        return ''
    }

    const clientRects = getAnnotationTextMarkupRects(params.annotation).flatMap(
        (rect) => {
            const clientRect = getEmbedPdfTextSelectionClientRect({
                container: params.container!,
                documentId: params.documentId,
                placement: {
                    pageIndex: params.annotation.pageIndex,
                    rect,
                    isVisible: true,
                },
                scroll: params.scroll!,
                viewport: params.viewport!,
            })
            return clientRect ? [clientRect] : []
        },
    )
    if (clientRects.length === 0) {
        return ''
    }

    const root = getEmbedPdfTextLayerRoot(params.container)
    const textElements = Array.from(
        root.querySelectorAll<HTMLElement>('.textLayer span'),
    )
        .map((element, index) => ({
            element,
            index,
            rect: element.getBoundingClientRect(),
            text: element.textContent ?? '',
        }))
        .filter((entry) => {
            if (entry.text.trim().length === 0) {
                return false
            }
            return clientRects.some((rect) => rectsIntersect(rect, entry.rect))
        })
        .sort((a, b) => {
            const topDifference = a.rect.top - b.rect.top
            if (Math.abs(topDifference) > 2) {
                return topDifference
            }
            const leftDifference = a.rect.left - b.rect.left
            if (Math.abs(leftDifference) > 2) {
                return leftDifference
            }
            return a.index - b.index
        })

    return normalizeExtractedPdfText(
        textElements.map((entry) => entry.text).join(' '),
    )
}

function renderEmbedPdfAreaSnapshot(params: {
    render: RenderCapability
    documentId: string
    pageIndex: number
    rect: Rect
}): Promise<EmbedPdfImageSnapshot | null> {
    return new Promise<Blob | null>((resolve) => {
        const timeoutId = window.setTimeout(() => {
            resolve(null)
        }, 5_000)
        const task = params.render
            .forDocument(params.documentId)
            .renderPageRect({
                pageIndex: params.pageIndex,
                rect: params.rect,
                options: {
                    imageType: 'image/png',
                    scaleFactor: 2,
                    withAnnotations: false,
                },
            })
        task.wait(
            (blob) => {
                window.clearTimeout(timeoutId)
                resolve(blob)
            },
            () => {
                window.clearTimeout(timeoutId)
                resolve(null)
            },
        )
    }).then((blob) => (blob ? blobToEmbedPdfImageSnapshot(blob) : null))
}

async function stagePdfImageSnapshot(params: {
    context: PdfDocumentRendererProps['context']
    imageId: string
    snapshot: EmbedPdfImageSnapshot
    sourceUrl: string
    sourceTitle?: string
}): Promise<void> {
    try {
        const result = await params.context.bgModules.imageSupport.uploadImage({
            id: params.imageId,
            bytes: params.snapshot.bytesBase64,
            mimeType: params.snapshot.mimeType,
            skipContentEntitySave: true,
            recoverable: true,
            description: '',
            fileName: `${params.imageId}.png`,
            isReference: true,
            sourceUrl: params.sourceUrl,
            sourceTitle: params.sourceTitle,
        })
        if (!result.staged) {
            params.context.events.emitDetached({
                type: 'showError',
                errorCategory: 'yellow',
                message:
                    'Keep this tab open while the highlight image uploads. Memex couldn’t save a copy on this device to retry later.',
            })
        }
    } catch (error) {
        // The selector and its cached preview are useful even when this device
        // cannot store a retry. Only selector failures should roll them back.
        reportPdfViewerError({
            context: params.context,
            error,
            operation: 'pdf-viewer:upload-image',
            message:
                'Couldn’t upload the highlight image. The preview is available in this tab.',
        })
    }
}

function reportPdfViewerError(params: {
    context: PdfDocumentRendererProps['context']
    error: unknown
    operation: string
    message: string
}): void {
    params.context.bgModules.errorHandling.events.emitDetached({
        type: 'captureError',
        error: params.error,
        options: { context: params.operation, errorClass: 'red' },
    })
    params.context.events.emitDetached({
        type: 'showError',
        errorCategory: 'red',
        message: params.message,
    })
}

function filterEmbedPdfResponsiveRules(
    responsive: ResponsiveRules | undefined,
    itemIds: Set<string>,
): ResponsiveRules | undefined {
    if (!responsive) {
        return responsive
    }

    return {
        ...responsive,
        breakpoints: Object.fromEntries(
            Object.entries(responsive.breakpoints).map(
                ([breakpointId, breakpoint]) => [
                    breakpointId,
                    {
                        ...breakpoint,
                        hide: breakpoint.hide?.filter(
                            (itemId) => !itemIds.has(itemId),
                        ),
                        show: breakpoint.show?.filter(
                            (itemId) => !itemIds.has(itemId),
                        ),
                    },
                ],
            ),
        ),
    }
}

function filterEmbedPdfToolbarItems(
    items: ToolbarItem[],
    commandIds: Set<string>,
): ToolbarItem[] {
    return items
        .map((item) => {
            if (item.type === 'group') {
                return {
                    ...item,
                    items: filterEmbedPdfToolbarItems(item.items, commandIds),
                }
            }
            if (item.type === 'tab-group') {
                return {
                    ...item,
                    tabs: item.tabs.filter(
                        (tab) => !commandIds.has(tab.commandId),
                    ),
                }
            }
            return item
        })
        .filter((item) => {
            if (item.type === 'command-button') {
                return !commandIds.has(item.commandId)
            }
            if (item.type === 'group') {
                return item.items.length > 0
            }
            if (item.type === 'tab-group') {
                return item.tabs.length > 0
            }
            return true
        })
}

function filterEmbedPdfMenuItems(
    items: MenuItem[],
    commandIds: Set<string>,
): MenuItem[] {
    return items
        .map((item) => {
            if (item.type === 'section') {
                return {
                    ...item,
                    items: filterEmbedPdfMenuItems(item.items, commandIds),
                }
            }
            return item
        })
        .filter((item) => {
            if (item.type === 'command') {
                return !commandIds.has(item.commandId)
            }
            if (item.type === 'section') {
                return item.items.length > 0
            }
            return true
        })
}

function getEmbedPdfHiddenToolbarItemIds(commandIds: string[]): Set<string> {
    return new Set(
        commandIds.flatMap((commandId) => [
            commandId,
            commandId.replace(/^annotation:/, ''),
            commandId.replace(/:/g, '-'),
        ]),
    )
}

function removeEmbedPdfUiCommands(
    registry: PluginRegistry | null,
    commandIds: string[],
): void {
    const disabledCommandIds = new Set(commandIds)
    const disabledToolbarItemIds = getEmbedPdfHiddenToolbarItemIds(commandIds)
    const ui = getEmbedPdfCapability<UICapability>(registry, 'ui')

    const schema = ui?.getSchema()
    if (!ui || !schema) {
        return
    }

    ui.mergeSchema({
        toolbars: Object.fromEntries(
            Object.entries(schema.toolbars).map(([toolbarId, toolbar]) => [
                toolbarId,
                {
                    ...toolbar,
                    responsive: filterEmbedPdfResponsiveRules(
                        toolbar.responsive,
                        disabledToolbarItemIds,
                    ),
                    items: filterEmbedPdfToolbarItems(
                        toolbar.items,
                        disabledCommandIds,
                    ),
                },
            ]),
        ),
        menus: Object.fromEntries(
            Object.entries(schema.menus).map(([menuId, menu]) => [
                menuId,
                {
                    ...menu,
                    items: filterEmbedPdfMenuItems(
                        menu.items,
                        disabledCommandIds,
                    ),
                },
            ]),
        ),
    })
}

function getAnnotationToolbarTool(params: {
    annotation: AnnotationCapability | null
    documentId: string
    toolId: string
}): PdfToolbarTool | null {
    const state = params.annotation?.forDocument(params.documentId).getState()
    const tool = params.annotation
        ?.getTools()
        .find((candidate) => candidate.id === params.toolId)
    if (!tool || PDF_INSERT_TOOL_IDS.has(tool.id)) {
        return null
    }

    return {
        id: tool.id,
        label: tool.name,
        active: state?.activeToolId === tool.id,
        disabled:
            params.annotation
                ?.forDocument(params.documentId)
                .isToolLocked(tool.id) ?? false,
    }
}

function getEmbedPdfSearchFlagState(flags: MatchFlag[]): {
    matchCase: boolean
    wholeWord: boolean
    consecutive: boolean
} {
    return {
        matchCase: flags.includes(MatchFlag.MatchCase),
        wholeWord: flags.includes(MatchFlag.MatchWholeWord),
        consecutive: flags.includes(MatchFlag.MatchConsecutive),
    }
}

function buildEmbedPdfSearchFlags(flags: {
    matchCase: boolean
    wholeWord: boolean
    consecutive: boolean
}): MatchFlag[] {
    return [
        ...(flags.matchCase ? [MatchFlag.MatchCase] : []),
        ...(flags.wholeWord ? [MatchFlag.MatchWholeWord] : []),
        ...(flags.consecutive ? [MatchFlag.MatchConsecutive] : []),
    ]
}

function createPdfToolbarControls(params: {
    registry: PluginRegistry | null
    documentId: string
    context: PdfDocumentRendererProps['context']
    nativeAnnotationSavePromisesRef: MutableRefObject<
        Map<string, Promise<PersistedEmbedPdfSelector | null>>
    >
    pendingAnnotationAppearancePatchesRef: MutableRefObject<
        Map<string, PendingEmbedPdfAnnotationAppearancePatch>
    >
}): PdfToolbarControls | null {
    const annotation = getEmbedPdfCapability<AnnotationCapability>(
        params.registry,
        'annotation',
    )
    const zoom = getEmbedPdfCapability<ZoomCapability>(params.registry, 'zoom')
    const search = getEmbedPdfCapability<SearchCapability>(
        params.registry,
        'search',
    )
    const spread = getEmbedPdfCapability<SpreadCapability>(
        params.registry,
        'spread',
    )
    const scroll = getEmbedPdfCapability<ScrollCapability>(
        params.registry,
        'scroll',
    )
    const ui = getEmbedPdfCapability<UICapability>(params.registry, 'ui')
    const documentManager = getEmbedPdfCapability<DocumentManagerCapability>(
        params.registry,
        'document-manager',
    )
    const print = getEmbedPdfCapability<PrintCapability>(
        params.registry,
        'print',
    )
    const fullscreen = getEmbedPdfCapability<FullscreenCapability>(
        params.registry,
        'fullscreen',
    )
    const history = getEmbedPdfCapability<HistoryCapability>(
        params.registry,
        'history',
    )
    const capture = getEmbedPdfCapability<CaptureCapability>(
        params.registry,
        'capture',
    )

    if (
        !params.registry ||
        !annotation ||
        !zoom ||
        !search ||
        !spread ||
        !scroll
    ) {
        return null
    }

    const annotationTools = PDF_ANNOTATION_TOOL_IDS.flatMap((toolId) => {
        const tool = getAnnotationToolbarTool({
            annotation,
            documentId: params.documentId,
            toolId,
        })
        return tool ? [tool] : []
    })
    const shapeTools = PDF_SHAPE_TOOL_IDS.flatMap((toolId) => {
        const tool = getAnnotationToolbarTool({
            annotation,
            documentId: params.documentId,
            toolId,
        })
        return tool ? [tool] : []
    })
    const zoomState = zoom.forDocument(params.documentId).getState()
    const searchState = search.forDocument(params.documentId).getState()
    const searchFlags = getEmbedPdfSearchFlagState(searchState.flags)
    const scrollState = params.registry.getStore().getState().plugins.scroll as
        | ScrollState
        | undefined
    const reportSearchError = (failure: PdfEngineError) => {
        if (failure.type === 'abort') {
            return
        }
        reportPdfViewerError({
            context: params.context,
            error: new Error(failure.reason.message),
            operation: 'pdf-viewer:search-document',
            message: 'Failed to search the PDF',
        })
    }
    const historyScope = history?.forDocument(params.documentId)
    const selectedTextMarkupAnnotations = annotation
        .forDocument(params.documentId)
        .getSelectedAnnotations()
        .map((trackedAnnotation) => trackedAnnotation.object)
        .filter(isTextMarkupAnnotation)
    return {
        documentId: params.documentId,
        annotationTools,
        shapeTools,
        selectedTextMarkupStyle:
            selectedTextMarkupAnnotations.length === 1
                ? getPdfTextMarkupType(selectedTextMarkupAnnotations[0])
                : null,
        zoomPercent: Math.round(zoomState.currentZoomLevel * 100),
        zoomPresets: zoom.getPresets().map((preset) => ({
            name: preset.name,
            value: preset.value,
        })),
        search: {
            query: searchState.query,
            total: searchState.total,
            activeResultIndex: searchState.activeResultIndex,
            loading: searchState.loading,
            active: searchState.active,
            showAllResults: searchState.showAllResults,
            ...searchFlags,
        },
        pageSettings: {
            spreadMode: spread
                .forDocument(params.documentId)
                .getSpreadMode() as PdfToolbarControls['pageSettings']['spreadMode'],
            scrollStrategy:
                scrollState?.documents[params.documentId]?.strategy ??
                scrollState?.defaultStrategy ??
                ScrollStrategy.Vertical,
        },
        history: {
            canUndo:
                historyScope?.canUndo(PDF_ANNOTATION_HISTORY_TOPIC) ?? false,
            canRedo:
                historyScope?.canRedo(PDF_ANNOTATION_HISTORY_TOPIC) ?? false,
        },
        setAnnotationTool: (toolId) => {
            annotation.forDocument(params.documentId).setActiveTool(toolId)
        },
        setSelectedTextMarkupStyle: (style) => {
            const scope = annotation.forDocument(params.documentId)
            const selectedAnnotations = scope
                .getSelectedAnnotations()
                .map((trackedAnnotation) => trackedAnnotation.object)
                .filter(isTextMarkupAnnotation)
            const didUpdate = updateSelectedEmbedPdfTextMarkupStyle({
                annotation: scope,
                style,
            })
            if (didUpdate) {
                void persistSelectedEmbedPdfAnnotationAppearance({
                    annotations: selectedAnnotations,
                    annotationScope: scope,
                    documentId: params.documentId,
                    context: params.context,
                    nativeAnnotationSavePromisesRef:
                        params.nativeAnnotationSavePromisesRef,
                    pendingAnnotationAppearancePatchesRef:
                        params.pendingAnnotationAppearancePatchesRef,
                    patch: { textMarkupStyle: style },
                }).catch((error) => {
                    params.context.services.logger.error(
                        'Failed to update PDF annotation style',
                        { error },
                    )
                    reportPdfViewerError({
                        context: params.context,
                        error,
                        operation: 'pdf-viewer:update-annotation-style',
                        message: 'Failed to update PDF annotation style',
                    })
                })
            }
            return didUpdate
        },
        requestZoom: (value) => {
            zoom.forDocument(params.documentId).requestZoom(value as ZoomLevel)
        },
        zoomIn: () => {
            zoom.forDocument(params.documentId).zoomIn()
        },
        zoomOut: () => {
            zoom.forDocument(params.documentId).zoomOut()
        },
        undo: () => {
            historyScope?.undo(PDF_ANNOTATION_HISTORY_TOPIC)
        },
        redo: () => {
            historyScope?.redo(PDF_ANNOTATION_HISTORY_TOPIC)
        },
        searchDocument: (query) => {
            const scope = search.forDocument(params.documentId)
            const normalizedQuery = query.trim()
            if (!normalizedQuery) {
                scope.stopSearch()
                return
            }
            scope.startSearch()
            scope
                .searchAllPages(normalizedQuery)
                .wait(() => undefined, reportSearchError)
        },
        nextSearchResult: () => {
            search.forDocument(params.documentId).nextResult()
        },
        previousSearchResult: () => {
            search.forDocument(params.documentId).previousResult()
        },
        setSearchShowAllResults: (showAllResults) => {
            search
                .forDocument(params.documentId)
                .setShowAllResults(showAllResults)
        },
        setSearchFlags: (flags) => {
            search
                .forDocument(params.documentId)
                .setFlags(buildEmbedPdfSearchFlags(flags))
            const query = search.forDocument(params.documentId).getState().query
            if (query.trim()) {
                search
                    .forDocument(params.documentId)
                    .searchAllPages(query)
                    .wait(() => undefined, reportSearchError)
            }
        },
        setSpreadMode: (mode) => {
            spread
                .forDocument(params.documentId)
                .setSpreadMode(mode as SpreadMode)
        },
        setScrollStrategy: (strategy) => {
            scroll
                .forDocument(params.documentId)
                .setScrollStrategy(strategy as ScrollStrategy)
        },
        setAnnotationColor: (color) => {
            applyEmbedPdfAnnotationColorDefaults(params.registry, color)
            const scope = annotation.forDocument(params.documentId)
            const selectedAnnotations = scope.getSelectedAnnotations()
            if (selectedAnnotations.length === 0) {
                return
            }
            const selectedAnnotationObjects = selectedAnnotations.map(
                (trackedAnnotation) => trackedAnnotation.object,
            )
            scope.updateAnnotations(
                selectedAnnotationObjects.map((annotation) => ({
                    pageIndex: annotation.pageIndex,
                    id: annotation.id,
                    patch: buildEmbedPdfAnnotationColorPatch(annotation, color),
                })),
            )
            void persistSelectedEmbedPdfAnnotationAppearance({
                annotations: selectedAnnotationObjects,
                annotationScope: scope,
                documentId: params.documentId,
                context: params.context,
                nativeAnnotationSavePromisesRef:
                    params.nativeAnnotationSavePromisesRef,
                pendingAnnotationAppearancePatchesRef:
                    params.pendingAnnotationAppearancePatchesRef,
                patch: { color },
            }).catch((error) => {
                params.context.services.logger.error(
                    'Failed to update PDF annotation color',
                    { error },
                )
                reportPdfViewerError({
                    context: params.context,
                    error,
                    operation: 'pdf-viewer:update-annotation-color',
                    message: 'Failed to update PDF annotation color',
                })
            })
        },
        toggleChapters: () => {
            const uiScope = ui?.forDocument(params.documentId)
            if (!uiScope) {
                return
            }
            const activeSidebar = uiScope.getActiveSidebar('left', 'main')
            const activeTab = uiScope.getSidebarTab('sidebar-panel')
            const nextTab =
                activeSidebar === 'sidebar-panel' && activeTab === 'outline'
                    ? 'thumbnails'
                    : 'outline'
            const willOpen = !uiScope.isSidebarOpen(
                'left',
                'main',
                'sidebar-panel',
            )
            uiScope.toggleSidebar('left', 'main', 'sidebar-panel', nextTab)
            if (willOpen && nextTab === 'thumbnails') {
                getEmbedPdfCapability<ThumbnailCapability>(
                    params.registry,
                    'thumbnail',
                )
                    ?.forDocument(params.documentId)
                    .updateWindow(0, 600)
            }
        },
        toggleSearchPanel: () => {
            ui?.forDocument(params.documentId).toggleSidebar(
                'right',
                'main',
                'search-panel',
            )
        },
        openFileDialog: () => {
            documentManager?.openFileDialog({ autoActivate: true })
            return documentManager != null
        },
        closeDocument: () => {
            documentManager?.closeDocument(params.documentId)
            return documentManager != null
        },
        openPrintDialog: () => {
            const uiScope = ui?.forDocument(params.documentId)
            if (uiScope) {
                uiScope.openModal('print-modal')
                return true
            }
            print?.forDocument(params.documentId).print()
            return print != null
        },
        openSecurityDialog: () => {
            const uiScope = ui?.forDocument(params.documentId)
            uiScope?.openModal('view-permissions-modal')
            return uiScope != null
        },
        toggleScreenshotCapture: () => {
            capture?.forDocument(params.documentId).toggleMarqueeCapture()
            return capture != null
        },
        toggleFullscreen: () => {
            fullscreen?.toggleFullscreen()
            return fullscreen != null
        },
        getAnnotations: () =>
            annotation
                .forDocument(params.documentId)
                .getAnnotations()
                .map((trackedAnnotation) => trackedAnnotation.object),
    }
}

export function getPdfSelectionDefaultColor(params: {
    context: PdfDocumentRendererProps['context']
    colorId?: number
    colorValue?: string
}): { color: number; colorValue?: string } {
    const settings = params.context.globalLogic.plugins.settings.state.settings
    const colors =
        settings?.highlightColors.config.colors ?? DEFAULT_HIGHLIGHT_COLORS
    const colorsArray = Array.isArray(colors) ? colors : Object.values(colors)

    if (params.colorId != null && Number.isFinite(params.colorId)) {
        return {
            color: params.colorId,
            colorValue:
                params.colorValue ??
                colorsArray.find((entry) => Number(entry.id) === params.colorId)
                    ?.value,
        }
    }

    if (params.colorValue != null) {
        const matchedColor = colorsArray.find(
            (entry) =>
                entry.value.toLowerCase() === params.colorValue?.toLowerCase(),
        )
        if (matchedColor != null) {
            return {
                color: Number(matchedColor.id),
                colorValue: matchedColor.value,
            }
        }
    }

    const color = settings?.highlightColors.localConfig.defaultColor ?? 1

    return {
        color,
        colorValue: colorsArray.find((entry) => Number(entry.id) === color)
            ?.value,
    }
}

function getActiveEmbedPdfTextSelection(params: {
    documentId: string
    activeSelectionRef: MutableRefObject<ActiveEmbedPdfTextSelection | null>
    latestSelectionRef: MutableRefObject<CachedEmbedPdfTextSelection | null>
}): ActiveEmbedPdfTextSelection | null {
    if (params.activeSelectionRef.current?.documentId !== params.documentId) {
        return null
    }
    if (params.latestSelectionRef.current?.documentId !== params.documentId) {
        return null
    }
    if (!params.latestSelectionRef.current.data.selectedText.trim()) {
        return null
    }

    return params.activeSelectionRef.current
}

function getCachedEmbedPdfTextSelection(params: {
    documentId: string
    latestSelectionRef: MutableRefObject<CachedEmbedPdfTextSelection | null>
}): CachedEmbedPdfTextSelection | null {
    if (params.latestSelectionRef.current?.documentId !== params.documentId) {
        return null
    }
    if (!params.latestSelectionRef.current.data.selectedText.trim()) {
        return null
    }

    return params.latestSelectionRef.current
}

function getEmbedPdfTextSelectionRequest(params: {
    documentId: string
    activeSelectionRef: MutableRefObject<ActiveEmbedPdfTextSelection | null>
    latestSelectionRef: MutableRefObject<CachedEmbedPdfTextSelection | null>
}): ActiveEmbedPdfTextSelection | null {
    const activeSelection = getActiveEmbedPdfTextSelection(params)
    if (activeSelection) {
        return activeSelection
    }
    const cachedSelection = getCachedEmbedPdfTextSelection(params)
    if (!cachedSelection) {
        return null
    }

    return {
        selectionId: `embedpdf-text-selection:${params.documentId}`,
        documentId: params.documentId,
    }
}

export function createEmbedPdfHighlightForCurrentSelection(params: {
    registry: PluginRegistry | null
    documentId: string
    latestSelectionRef: MutableRefObject<CachedEmbedPdfTextSelection | null>
}): boolean {
    return createEmbedPdfTextMarkupForCurrentSelection({
        registry: params.registry,
        documentId: params.documentId,
        latestSelectionRef: params.latestSelectionRef,
        toolId: 'highlight',
    })
}

function createEmbedPdfTextMarkupForCurrentSelection(params: {
    registry: PluginRegistry | null
    documentId: string
    latestSelectionRef: MutableRefObject<CachedEmbedPdfTextSelection | null>
    toolId: 'highlight'
}): boolean {
    const annotation = getEmbedPdfCapability<AnnotationCapability>(
        params.registry,
        'annotation',
    )
    const selection = getEmbedPdfCapability<SelectionCapability>(
        params.registry,
        'selection',
    )
    if (!annotation || !selection) {
        return false
    }

    const selectionScope = selection.forDocument(params.documentId)
    const formattedSelection = selectionScope.getFormattedSelection()
    if (formattedSelection.length === 0) {
        return false
    }

    const textMarkupTool = annotation.getTool(params.toolId)
    if (!textMarkupTool) {
        return false
    }

    const selectedText =
        getCachedEmbedPdfTextSelection({
            documentId: params.documentId,
            latestSelectionRef: params.latestSelectionRef,
        })?.data.selectedText || undefined
    const annotationScope = annotation.forDocument(params.documentId)
    const shouldSelectAfterCreate =
        textMarkupTool.behavior?.selectAfterCreate ?? true

    for (const selectionEntry of formattedSelection) {
        const annotationId = generateUUID()
        annotationScope.createAnnotation(selectionEntry.pageIndex, {
            ...textMarkupTool.defaults,
            id: annotationId,
            pageIndex: selectionEntry.pageIndex,
            rect: selectionEntry.rect,
            segmentRects: selectionEntry.segmentRects,
            created: new Date(),
            ...(selectedText ? { custom: { text: selectedText } } : {}),
        } as PdfAnnotationObject)

        if (shouldSelectAfterCreate) {
            annotationScope.selectAnnotation(
                selectionEntry.pageIndex,
                annotationId,
            )
        }
    }

    selectionScope.clear()
    annotation.setActiveTool(null)
    return true
}

function hasSelectedEmbedPdfAnnotations(params: {
    annotation: Pick<
        EmbedPdfAnnotationSelectionReader,
        'getSelectedAnnotations'
    >
}): boolean {
    return params.annotation.getSelectedAnnotations().length > 0
}

function getSelectedEmbedPdfAnnotation(
    annotation: Pick<
        EmbedPdfAnnotationSelectionReader,
        'getSelectedAnnotations'
    >,
): PdfAnnotationObject | null {
    return annotation.getSelectedAnnotations()[0]?.object ?? null
}

function getSelectedPendingEmbedPdfImageAnnotation(params: {
    annotation: Pick<
        EmbedPdfAnnotationSelectionReader,
        'getSelectedAnnotations'
    >
    contentEntities: Record<string, ContentEntity | undefined>
}): EmbedPdfRectangleAnnotation | null {
    const selectedAnnotation = getSelectedEmbedPdfAnnotation(params.annotation)
    if (!selectedAnnotation || !isRectLikeAnnotation(selectedAnnotation)) {
        return null
    }

    return getMemexPdfSelectorTarget({
        annotation: selectedAnnotation,
        contentEntities: params.contentEntities,
    }) == null
        ? selectedAnnotation
        : null
}

function getSelectedPendingEmbedPdfAnnotation(params: {
    annotation: Pick<
        EmbedPdfAnnotationSelectionReader,
        'getSelectedAnnotations'
    >
    pendingSelections?: Map<string, PendingEmbedPdfImageSelection>
}): PdfAnnotationObject | null {
    const selectedAnnotation = getSelectedEmbedPdfAnnotation(params.annotation)
    if (!selectedAnnotation) {
        return null
    }

    return params.pendingSelections?.has(selectedAnnotation.id)
        ? selectedAnnotation
        : null
}

type PersistedEmbedPdfSelector =
    | ImageSelectorEntity
    | DrawingSelectorEntity
    | TextSelectorEntity

function getEmbedPdfAnnotationSaveKey(params: {
    documentId: string
    annotation: Pick<PdfAnnotationObject, 'id'>
}): string {
    return `${params.documentId}:${params.annotation.id}`
}

function recordPendingEmbedPdfAnnotationAppearancePatch(params: {
    pendingAnnotationAppearancePatchesRef: MutableRefObject<
        Map<string, PendingEmbedPdfAnnotationAppearancePatch>
    >
    documentId: string
    annotation: Pick<PdfAnnotationObject, 'id'>
    patch: PendingEmbedPdfAnnotationAppearancePatch
}): void {
    const saveKey = getEmbedPdfAnnotationSaveKey({
        documentId: params.documentId,
        annotation: params.annotation,
    })
    params.pendingAnnotationAppearancePatchesRef.current.set(
        saveKey,
        mergeEmbedPdfAnnotationAppearancePatch(
            params.pendingAnnotationAppearancePatchesRef.current.get(saveKey),
            params.patch,
        ),
    )
}

function getDirectEmbedPdfSelectorIdCandidates(
    annotation: PdfAnnotationObject,
): string[] {
    const candidateIds: string[] = []
    if (typeof annotation.id === 'string' && annotation.id.length > 0) {
        candidateIds.push(annotation.id)
    }

    const memexSelectorId = getAnnotationMemexSelectorId(annotation)
    if (memexSelectorId && !candidateIds.includes(memexSelectorId)) {
        candidateIds.push(memexSelectorId)
    }

    const legacySelectorId = getTextMarkupSelectorIdFromAnnotationId(
        annotation.id,
    )
    if (legacySelectorId && !candidateIds.includes(legacySelectorId)) {
        candidateIds.push(legacySelectorId)
    }

    return candidateIds
}

function getReferenceableEmbedPdfSelectorById(params: {
    selectorId: string
    contentEntities: Record<string, ContentEntity | undefined>
}): PersistedEmbedPdfSelector | null {
    const selector = params.contentEntities[params.selectorId]
    return selector && isEmbedPdfReferenceableSelector(selector)
        ? selector
        : null
}

async function fetchSavedEmbedPdfSelectorById(params: {
    selectorId: string
    context: PdfDocumentRendererProps['context']
}): Promise<PersistedEmbedPdfSelector | null> {
    const fetchedEntities =
        await params.context.bgModules.pageInteractions.getContentEntities({
            contentIds: [params.selectorId],
        })
    if (fetchedEntities.length > 0) {
        params.context.globalLogic.addContentEntitiesToCache(fetchedEntities)
    }

    const selector = fetchedEntities.find(
        (entity): entity is PersistedEmbedPdfSelector =>
            isEmbedPdfReferenceableSelector(entity) &&
            entity.id === params.selectorId,
    )
    return selector ?? null
}

function buildEmbedPdfSelectorWithAppearancePatch(params: {
    selector: PersistedEmbedPdfSelector
    annotation: PdfAnnotationObject
    patch: PendingEmbedPdfAnnotationAppearancePatch
    context: PdfDocumentRendererProps['context']
}): PersistedEmbedPdfSelector {
    const effectiveAnnotation = applyEmbedPdfAnnotationAppearancePatch(
        params.annotation,
        params.patch,
    )
    const color =
        params.patch.color != null
            ? getPdfAnnotationColorId({
                  annotation: effectiveAnnotation,
                  context: params.context,
              })
            : 'color' in params.selector
              ? params.selector.color
              : undefined
    const updatedAt = Date.now()

    if (params.selector.selector_type === 'text_selector') {
        return {
            ...params.selector,
            ...(color != null ? { color } : {}),
            position: {
                ...params.selector.position,
                ...(params.patch.textMarkupStyle
                    ? { pdfMarkupType: params.patch.textMarkupStyle }
                    : {}),
            },
            updated_at: updatedAt,
        }
    }

    return {
        ...params.selector,
        ...(color != null ? { color } : {}),
        updated_at: updatedAt,
    }
}

export async function persistSelectedEmbedPdfAnnotationAppearance(params: {
    annotations: PdfAnnotationObject[]
    annotationScope?: Pick<
        ReturnType<AnnotationCapability['forDocument']>,
        'getAnnotationById' | 'updateAnnotations'
    >
    documentId: string
    context: PdfDocumentRendererProps['context']
    nativeAnnotationSavePromisesRef: MutableRefObject<
        Map<string, Promise<PersistedEmbedPdfSelector | null>>
    >
    pendingAnnotationAppearancePatchesRef: MutableRefObject<
        Map<string, PendingEmbedPdfAnnotationAppearancePatch>
    >
    patch: PendingEmbedPdfAnnotationAppearancePatch
}): Promise<void> {
    const optimisticAnnotations = params.annotations.map((annotation) => ({
        annotation,
        optimistic: params.annotationScope?.getAnnotationById(annotation.id)
            ?.object,
    }))
    const failures: unknown[] = []

    for (const { annotation, optimistic } of optimisticAnnotations) {
        const saveKey = getEmbedPdfAnnotationSaveKey({
            documentId: params.documentId,
            annotation,
        })
        const pendingSave =
            params.nativeAnnotationSavePromisesRef.current.has(saveKey)

        let selector: PersistedEmbedPdfSelector | null = null
        for (const selectorId of getDirectEmbedPdfSelectorIdCandidates(
            annotation,
        )) {
            selector =
                getReferenceableEmbedPdfSelectorById({
                    selectorId,
                    contentEntities:
                        params.context.globalLogic.state.contentEntities,
                }) ??
                (await fetchSavedEmbedPdfSelectorById({
                    selectorId,
                    context: params.context,
                }))
            if (selector) {
                break
            }
        }

        if (!selector || pendingSave) {
            recordPendingEmbedPdfAnnotationAppearancePatch({
                pendingAnnotationAppearancePatchesRef:
                    params.pendingAnnotationAppearancePatchesRef,
                documentId: params.documentId,
                annotation,
                patch: params.patch,
            })
        }

        if (!selector) {
            continue
        }

        const updatedSelector = buildEmbedPdfSelectorWithAppearancePatch({
            selector,
            annotation,
            patch: params.patch,
            context: params.context,
        })
        const { globalLogic } = params.context
        globalLogic.addContentEntitiesToCache([updatedSelector])
        const optimisticSelector =
            globalLogic.state.contentEntities[selector.id]
        try {
            await params.context.bgModules.pageInteractions.updateSelector({
                selector: updatedSelector,
            })
        } catch (error) {
            if (
                globalLogic.state.contentEntities[selector.id] ===
                optimisticSelector
            ) {
                globalLogic.addContentEntitiesToCache([selector])
            }
            if (
                optimistic &&
                params.annotationScope?.getAnnotationById(annotation.id)
                    ?.object === optimistic
            ) {
                const persistedSelector =
                    getReferenceableEmbedPdfSelectorById({
                        selectorId: selector.id,
                        contentEntities:
                            params.context.globalLogic.state.contentEntities,
                    }) ?? selector
                const color =
                    'color' in persistedSelector
                        ? persistedSelector.color
                        : undefined
                const markupStyle =
                    persistedSelector.selector_type === 'text_selector'
                        ? getPdfTextSelectorMarkupType(persistedSelector)
                        : null
                params.annotationScope.updateAnnotations([
                    {
                        pageIndex: annotation.pageIndex,
                        id: annotation.id,
                        patch: {
                            ...(params.patch.textMarkupStyle && markupStyle
                                ? { type: getPdfTextMarkupSubtype(markupStyle) }
                                : {}),
                            ...(params.patch.color != null
                                ? buildEmbedPdfAnnotationColorPatch(
                                      annotation,
                                      getHighlightColorValue({
                                          context: params.context,
                                          color,
                                      }),
                                  )
                                : {}),
                        },
                    },
                ])
            }
            failures.push(error)
        }
    }
    if (failures.length > 0) {
        throw new AggregateError(failures, 'Failed to update PDF annotations')
    }
}

export function syncEmbedPdfAnnotationMemexSelectorIds(params: {
    annotation: Pick<AnnotationCapability, 'forDocument'>
    documentId: string
    annotations: PdfAnnotationObject[]
    selectorId: string
}): void {
    const patches = params.annotations
        .filter(
            (annotation) =>
                getAnnotationMemexSelectorId(annotation) !== params.selectorId,
        )
        .map((annotation) => ({
            pageIndex: annotation.pageIndex,
            id: annotation.id,
            patch: {
                custom: {
                    ...(annotation.custom != null &&
                    typeof annotation.custom === 'object'
                        ? annotation.custom
                        : {}),
                    memexSelectorId: params.selectorId,
                },
            } satisfies Partial<PdfAnnotationObject>,
        }))

    if (patches.length === 0) {
        return
    }

    params.annotation.forDocument(params.documentId).updateAnnotations(patches)
}

async function ensureSavedEmbedPdfSelectorForAnnotation(params: {
    annotation: PdfAnnotationObject
    documentId: string
    registry: PluginRegistry | null
    container: HTMLElement | null
    latestSelectionRef: MutableRefObject<CachedEmbedPdfTextSelection | null>
    nativeAnnotationSavePromisesRef: MutableRefObject<
        Map<string, Promise<PersistedEmbedPdfSelector | null>>
    >
    context: PdfDocumentRendererProps['context']
    resolvedDocument: PdfDocumentRendererProps['resolvedDocument']
    pendingAnnotationAppearancePatchesRef?: MutableRefObject<
        Map<string, PendingEmbedPdfAnnotationAppearancePatch>
    >
}): Promise<PersistedEmbedPdfSelector | null> {
    const contentEntities = {
        ...params.context.globalLogic.state.contentEntities,
        ...params.context.globalLogic.state.contentEntities,
    }
    for (const selectorId of getDirectEmbedPdfSelectorIdCandidates(
        params.annotation,
    )) {
        const cachedSelector = getReferenceableEmbedPdfSelectorById({
            selectorId,
            contentEntities,
        })
        if (cachedSelector) {
            return cachedSelector
        }

        const fetchedSelector = await fetchSavedEmbedPdfSelectorById({
            selectorId,
            context: params.context,
        })
        if (fetchedSelector) {
            return fetchedSelector
        }
    }

    const pendingSavePromise = isTextMarkupAnnotation(params.annotation)
        ? (params.nativeAnnotationSavePromisesRef.current.get(
              getEmbedPdfAnnotationSaveKey({
                  documentId: params.documentId,
                  annotation: params.annotation,
              }),
          ) ?? null)
        : null
    if (pendingSavePromise) {
        return pendingSavePromise
    }

    const render = getEmbedPdfCapability<RenderCapability>(
        params.registry,
        'render',
    )
    const selection = getEmbedPdfCapability<SelectionCapability>(
        params.registry,
        'selection',
    )
    const scroll = getEmbedPdfCapability<ScrollCapability>(
        params.registry,
        'scroll',
    )
    const viewport = getEmbedPdfCapability<ViewportCapability>(
        params.registry,
        'viewport',
    )
    const annotationText =
        getPdfAnnotationText(params.annotation) ||
        getEmbedPdfAnnotationTextFromSelectionData({
            annotation: params.annotation,
            documentId: params.documentId,
            cachedSelection: params.latestSelectionRef.current,
        }) ||
        (await getEmbedPdfAnnotationTextFromActiveSelection({
            annotation: params.annotation,
            documentId: params.documentId,
            selection,
        })) ||
        getEmbedPdfAnnotationTextFromDom({
            annotation: params.annotation,
            container: params.container,
            documentId: params.documentId,
            scroll,
            viewport,
        })

    const selector = await saveEmbedPdfPaintedAnnotationSelector({
        annotation: params.annotation,
        render,
        documentId: params.documentId,
        context: params.context,
        resolvedDocument: params.resolvedDocument,
        text: annotationText || undefined,
        allowMemexSelectorId: true,
        getAppearancePatch: () =>
            params.pendingAnnotationAppearancePatchesRef?.current.get(
                getEmbedPdfAnnotationSaveKey({
                    documentId: params.documentId,
                    annotation: params.annotation,
                }),
            ),
    })
    const annotation = getEmbedPdfCapability<AnnotationCapability>(
        params.registry,
        'annotation',
    )
    if (selector && annotation && isTextMarkupAnnotation(params.annotation)) {
        syncEmbedPdfAnnotationMemexSelectorIds({
            annotation,
            documentId: params.documentId,
            annotations: [params.annotation],
            selectorId: selector.id,
        })
    }

    return selector
}

async function saveSelectedEmbedPdfAnnotationAndOpenReference(params: {
    annotation: PdfAnnotationObject
    documentId: string
    registry: PluginRegistry | null
    container: HTMLElement | null
    latestSelectionRef: MutableRefObject<CachedEmbedPdfTextSelection | null>
    nativeAnnotationSavePromisesRef: MutableRefObject<
        Map<string, Promise<PersistedEmbedPdfSelector | null>>
    >
    pendingAnnotationAppearancePatchesRef?: MutableRefObject<
        Map<string, PendingEmbedPdfAnnotationAppearancePatch>
    >
    pendingPdfImageSelectionsRef?: MutableRefObject<
        Map<string, PendingEmbedPdfImageSelection>
    >
    context: PdfDocumentRendererProps['context']
    resolvedDocument: PdfDocumentRendererProps['resolvedDocument']
    event: Parameters<typeof openPdfImageSelectorReference>[0]['event']
}): Promise<void> {
    params.pendingPdfImageSelectionsRef?.current.delete(params.annotation.id)
    const selector = await ensureSavedEmbedPdfSelectorForAnnotation({
        annotation: params.annotation,
        documentId: params.documentId,
        registry: params.registry,
        container: params.container,
        latestSelectionRef: params.latestSelectionRef,
        nativeAnnotationSavePromisesRef: params.nativeAnnotationSavePromisesRef,
        pendingAnnotationAppearancePatchesRef:
            params.pendingAnnotationAppearancePatchesRef,
        context: params.context,
        resolvedDocument: params.resolvedDocument,
    })

    if (!selector) {
        params.context.events.emitDetached({
            type: 'showError',
            errorCategory: 'red',
            message: 'Failed to save PDF highlight',
        })
        return
    }

    await openPdfImageSelectorReference({
        selector,
        event: params.event,
        context: params.context,
    })
    params.context.events.emitDetached({
        type: 'highlightClicked',
        contentId: selector.id,
    })
}

export function getSelectedEmbedPdfSelectorColorTarget(params: {
    annotation: Pick<
        EmbedPdfAnnotationSelectionReader,
        'getSelectedAnnotations'
    >
    contentEntities: Record<string, ContentEntity | undefined>
    context: PdfDocumentRendererProps['context']
}): SelectedEmbedPdfSelectorColorTarget | null {
    const selectedTargets = getSelectedMemexPdfSelectorTargets({
        annotation: params.annotation,
        contentEntities: params.contentEntities,
    })
    const selectorIds = [
        ...new Set(selectedTargets.map((target) => target.selectorId)),
    ]

    if (selectorIds.length !== 1) {
        return null
    }

    const selectorId = selectorIds[0]
    const selectedTarget = selectedTargets.find(
        (target) => target.selectorId === selectorId,
    )
    const selector = params.contentEntities[selectorId]

    if (
        !selectedTarget ||
        !selector ||
        selector.type !== 'selector' ||
        !isEmbedPdfReferenceableSelector(selector)
    ) {
        return null
    }

    return {
        selector,
        selectorId,
        annotation: selectedTarget.annotation,
        colorValue: getHighlightColorValue({
            color: 'color' in selector ? selector.color : undefined,
            userId: selector.user_id,
            context: params.context,
        }),
    }
}

export function getOpenPdfSelectorColorMenuState(params: {
    annotation: Pick<
        EmbedPdfAnnotationSelectionReader,
        'getSelectedAnnotations'
    >
    contentEntities: Record<string, ContentEntity | undefined>
    context: PdfDocumentRendererProps['context']
    documentId: string
    container: HTMLElement | null
    scroll: ScrollCapability | null
    viewport: ViewportCapability | null
}): PdfSelectorColorMenuState | null {
    const target = getSelectedEmbedPdfSelectorColorTarget({
        annotation: params.annotation,
        contentEntities: params.contentEntities,
        context: params.context,
    })

    if (!target || !params.container || !params.scroll || !params.viewport) {
        return null
    }

    const rect = getEmbedPdfAnnotationClientRect({
        container: params.container,
        documentId: params.documentId,
        annotation: target.annotation,
        scroll: params.scroll,
        viewport: params.viewport,
    })

    if (!rect) {
        return null
    }

    return {
        kind: 'selector',
        documentId: params.documentId,
        selectorId: target.selectorId,
        rect,
        colorValue: target.colorValue,
    }
}

export function createEmbedPdfMemexSelectionCommands(params: {
    confirmAction: (message: string) => Promise<boolean>
    registry: PluginRegistry | null
    containerRef: MutableRefObject<HTMLDivElement | null>
    context: PdfDocumentRendererProps['context']
    resolvedDocument: PdfDocumentRendererProps['resolvedDocument']
    activeSelectionRef: MutableRefObject<ActiveEmbedPdfTextSelection | null>
    latestSelectionRef: MutableRefObject<CachedEmbedPdfTextSelection | null>
    pendingNativePdfTextSelectionActionRef: MutableRefObject<PendingEmbedPdfNativeTextSelectionAction | null>
    nativeAnnotationSavePromisesRef: MutableRefObject<
        Map<string, Promise<PersistedEmbedPdfSelector | null>>
    >
    pendingAnnotationAppearancePatchesRef?: MutableRefObject<
        Map<string, PendingEmbedPdfAnnotationAppearancePatch>
    >
    pendingPdfImageSelectionsRef?: MutableRefObject<
        Map<string, PendingEmbedPdfImageSelection>
    >
    onPdfAnnotationStyleMenuRequested?: () => void
    pdfAnnotationColorIdRef: MutableRefObject<number | undefined>
    pdfAnnotationColorRef: MutableRefObject<string | undefined>
    getShiftKeyDown?: () => boolean
}): Command[] {
    return [
        {
            id: PDF_MEMEX_SELECTION_COMMAND_IDS.highlight,
            label: 'Highlight',
            icon: PDF_MEMEX_SELECTION_ICONS.highlight,
            action: ({ documentId }) => {
                const annotation = getEmbedPdfCapability<AnnotationCapability>(
                    params.registry,
                    'annotation',
                )
                const pendingAnnotation = annotation
                    ? (getSelectedPendingEmbedPdfImageAnnotation({
                          annotation: annotation.forDocument(documentId),
                          contentEntities: {
                              ...params.context.globalLogic.state
                                  .contentEntities,
                              ...params.context.globalLogic.state
                                  .contentEntities,
                          },
                      }) ??
                      getSelectedPendingEmbedPdfAnnotation({
                          annotation: annotation.forDocument(documentId),
                          pendingSelections:
                              params.pendingPdfImageSelectionsRef?.current,
                      }))
                    : null
                if (pendingAnnotation) {
                    void saveSelectedEmbedPdfAnnotationAndOpenReference({
                        annotation: pendingAnnotation,
                        documentId,
                        registry: params.registry,
                        container: params.containerRef.current,
                        latestSelectionRef: params.latestSelectionRef,
                        nativeAnnotationSavePromisesRef:
                            params.nativeAnnotationSavePromisesRef,
                        pendingAnnotationAppearancePatchesRef:
                            params.pendingAnnotationAppearancePatchesRef,
                        pendingPdfImageSelectionsRef:
                            params.pendingPdfImageSelectionsRef,
                        context: params.context,
                        resolvedDocument: params.resolvedDocument,
                        event: {},
                    }).catch((error) => {
                        params.context.services.logger.error(
                            'Failed to save PDF annotation selector',
                            { error },
                        )
                        params.context.events.emitDetached({
                            type: 'showError',
                            errorCategory: 'red',
                            message: 'Failed to save PDF highlight',
                        })
                    })
                    return
                }

                const activeSelection = getEmbedPdfTextSelectionRequest({
                    documentId,
                    activeSelectionRef: params.activeSelectionRef,
                    latestSelectionRef: params.latestSelectionRef,
                })
                if (!activeSelection) {
                    return
                }

                params.pendingNativePdfTextSelectionActionRef.current = null
                if (
                    !createEmbedPdfHighlightForCurrentSelection({
                        registry: params.registry,
                        documentId: activeSelection.documentId,
                        latestSelectionRef: params.latestSelectionRef,
                    })
                ) {
                    params.context.events.emitDetached({
                        type: 'showError',
                        errorCategory: 'red',
                        message: 'Failed to create PDF highlight',
                    })
                }
            },
            visible: ({ documentId }) => {
                const annotation = getEmbedPdfCapability<AnnotationCapability>(
                    params.registry,
                    'annotation',
                )
                if (annotation) {
                    const annotationScope = annotation.forDocument(documentId)
                    const pendingAnnotation =
                        getSelectedPendingEmbedPdfImageAnnotation({
                            annotation: annotationScope,
                            contentEntities: {
                                ...params.context.globalLogic.state
                                    .contentEntities,
                                ...params.context.globalLogic.state
                                    .contentEntities,
                            },
                        }) ??
                        getSelectedPendingEmbedPdfAnnotation({
                            annotation: annotationScope,
                            pendingSelections:
                                params.pendingPdfImageSelectionsRef?.current,
                        })
                    if (pendingAnnotation) {
                        return true
                    }
                }
                if (
                    annotation &&
                    hasSelectedEmbedPdfAnnotations({
                        annotation: annotation.forDocument(documentId),
                    })
                ) {
                    return false
                }

                return (
                    getEmbedPdfTextSelectionRequest({
                        documentId,
                        activeSelectionRef: params.activeSelectionRef,
                        latestSelectionRef: params.latestSelectionRef,
                    }) != null
                )
            },
        },
        {
            id: PDF_MEMEX_SELECTION_COMMAND_IDS.note,
            label: 'Note',
            icon: PDF_MEMEX_SELECTION_ICONS.note,
            action: ({ documentId }) => {
                const shiftKey = params.getShiftKeyDown?.() === true
                const annotation = getEmbedPdfCapability<AnnotationCapability>(
                    params.registry,
                    'annotation',
                )
                const selectedAnnotation = annotation
                    ? getSelectedEmbedPdfAnnotation(
                          annotation.forDocument(documentId),
                      )
                    : null
                if (selectedAnnotation) {
                    void saveSelectedEmbedPdfAnnotationAndOpenReference({
                        annotation: selectedAnnotation,
                        documentId,
                        registry: params.registry,
                        container: params.containerRef.current,
                        latestSelectionRef: params.latestSelectionRef,
                        nativeAnnotationSavePromisesRef:
                            params.nativeAnnotationSavePromisesRef,
                        pendingAnnotationAppearancePatchesRef:
                            params.pendingAnnotationAppearancePatchesRef,
                        pendingPdfImageSelectionsRef:
                            params.pendingPdfImageSelectionsRef,
                        context: params.context,
                        resolvedDocument: params.resolvedDocument,
                        event: {
                            openEditor: true,
                            ...(shiftKey ? { shiftKey } : {}),
                        },
                    }).catch((error) => {
                        params.context.services.logger.error(
                            'Failed to save PDF annotation selector',
                            { error },
                        )
                        params.context.events.emitDetached({
                            type: 'showError',
                            errorCategory: 'red',
                            message: 'Failed to save PDF highlight',
                        })
                    })
                    return
                }

                const activeSelection = getEmbedPdfTextSelectionRequest({
                    documentId,
                    activeSelectionRef: params.activeSelectionRef,
                    latestSelectionRef: params.latestSelectionRef,
                })
                if (activeSelection) {
                    params.pendingNativePdfTextSelectionActionRef.current = {
                        selectionId: activeSelection.selectionId,
                        documentId: activeSelection.documentId,
                        openEditor: true,
                        ...(shiftKey ? { shiftKey } : {}),
                    }
                    if (
                        !createEmbedPdfHighlightForCurrentSelection({
                            registry: params.registry,
                            documentId: activeSelection.documentId,
                            latestSelectionRef: params.latestSelectionRef,
                        })
                    ) {
                        params.pendingNativePdfTextSelectionActionRef.current =
                            null
                        params.context.events.emitDetached({
                            type: 'showError',
                            errorCategory: 'red',
                            message: 'Failed to create PDF highlight',
                        })
                    }
                    return
                }
            },
            visible: ({ documentId }) => {
                if (
                    getEmbedPdfTextSelectionRequest({
                        documentId,
                        activeSelectionRef: params.activeSelectionRef,
                        latestSelectionRef: params.latestSelectionRef,
                    }) != null
                ) {
                    return true
                }
                const annotation = getEmbedPdfCapability<AnnotationCapability>(
                    params.registry,
                    'annotation',
                )
                return (
                    !!annotation &&
                    hasSelectedEmbedPdfAnnotations({
                        annotation: annotation.forDocument(documentId),
                    })
                )
            },
        },
        {
            id: PDF_MEMEX_SELECTION_COMMAND_IDS.ai,
            label: 'Ask',
            icon: PDF_MEMEX_SELECTION_ICONS.ai,
            action: ({ documentId }) => {
                const annotation = getEmbedPdfCapability<AnnotationCapability>(
                    params.registry,
                    'annotation',
                )
                const selectedAnnotation = annotation
                    ? getSelectedEmbedPdfAnnotation(
                          annotation.forDocument(documentId),
                      )
                    : null
                if (selectedAnnotation) {
                    void saveSelectedEmbedPdfAnnotationAndOpenReference({
                        annotation: selectedAnnotation,
                        documentId,
                        registry: params.registry,
                        container: params.containerRef.current,
                        latestSelectionRef: params.latestSelectionRef,
                        nativeAnnotationSavePromisesRef:
                            params.nativeAnnotationSavePromisesRef,
                        pendingAnnotationAppearancePatchesRef:
                            params.pendingAnnotationAppearancePatchesRef,
                        pendingPdfImageSelectionsRef:
                            params.pendingPdfImageSelectionsRef,
                        context: params.context,
                        resolvedDocument: params.resolvedDocument,
                        event: {
                            addToAi: true,
                        },
                    }).catch((error) => {
                        params.context.services.logger.error(
                            'Failed to save PDF annotation selector',
                            { error },
                        )
                        params.context.events.emitDetached({
                            type: 'showError',
                            errorCategory: 'red',
                            message: 'Failed to save PDF highlight',
                        })
                    })
                    return
                }

                const activeSelection = getEmbedPdfTextSelectionRequest({
                    documentId,
                    activeSelectionRef: params.activeSelectionRef,
                    latestSelectionRef: params.latestSelectionRef,
                })
                if (activeSelection) {
                    params.pendingNativePdfTextSelectionActionRef.current = {
                        selectionId: activeSelection.selectionId,
                        documentId: activeSelection.documentId,
                        addToAi: true,
                    }
                    if (
                        !createEmbedPdfHighlightForCurrentSelection({
                            registry: params.registry,
                            documentId: activeSelection.documentId,
                            latestSelectionRef: params.latestSelectionRef,
                        })
                    ) {
                        params.pendingNativePdfTextSelectionActionRef.current =
                            null
                        params.context.events.emitDetached({
                            type: 'showError',
                            errorCategory: 'red',
                            message: 'Failed to create PDF highlight',
                        })
                    }
                }
            },
            visible: ({ documentId }) => {
                if (
                    getEmbedPdfTextSelectionRequest({
                        documentId,
                        activeSelectionRef: params.activeSelectionRef,
                        latestSelectionRef: params.latestSelectionRef,
                    }) != null
                ) {
                    return true
                }
                const annotation = getEmbedPdfCapability<AnnotationCapability>(
                    params.registry,
                    'annotation',
                )
                return (
                    !!annotation &&
                    hasSelectedEmbedPdfAnnotations({
                        annotation: annotation.forDocument(documentId),
                    })
                )
            },
        },
        {
            id: PDF_MEMEX_SELECTION_COMMAND_IDS.style,
            label: 'Style',
            icon: PDF_MEMEX_SELECTION_ICONS.style,
            action: ({ documentId }) => {
                const activeSelection = getEmbedPdfTextSelectionRequest({
                    documentId,
                    activeSelectionRef: params.activeSelectionRef,
                    latestSelectionRef: params.latestSelectionRef,
                })
                if (activeSelection) {
                    params.pendingNativePdfTextSelectionActionRef.current = null
                    if (
                        !createEmbedPdfHighlightForCurrentSelection({
                            registry: params.registry,
                            documentId: activeSelection.documentId,
                            latestSelectionRef: params.latestSelectionRef,
                        })
                    ) {
                        params.context.events.emitDetached({
                            type: 'showError',
                            errorCategory: 'red',
                            message: 'Failed to create PDF highlight',
                        })
                        return
                    }
                }

                params.onPdfAnnotationStyleMenuRequested?.()
            },
            visible: ({ documentId }) => {
                if (
                    getEmbedPdfTextSelectionRequest({
                        documentId,
                        activeSelectionRef: params.activeSelectionRef,
                        latestSelectionRef: params.latestSelectionRef,
                    }) != null
                ) {
                    return true
                }
                const annotation = getEmbedPdfCapability<AnnotationCapability>(
                    params.registry,
                    'annotation',
                )
                return (
                    !!annotation &&
                    hasSelectedEmbedPdfAnnotations({
                        annotation: annotation.forDocument(documentId),
                    })
                )
            },
        },
        {
            id: PDF_MEMEX_SELECTION_COMMAND_IDS.delete,
            label: 'Delete',
            icon: PDF_MEMEX_SELECTION_ICONS.delete,
            action: ({ documentId }) => {
                const annotation = getEmbedPdfCapability<AnnotationCapability>(
                    params.registry,
                    'annotation',
                )
                if (!annotation) {
                    return
                }

                const selectedSelectorIds = getSelectedMemexPdfSelectorIds({
                    annotation: annotation.forDocument(documentId),
                    contentEntities:
                        params.context.globalLogic.state.contentEntities,
                })
                const currentUserNotes = new Map<
                    AnnotationEntity['id'],
                    { note: AnnotationEntity; selectorIds: Set<string> }
                >()
                for (const selectorId of selectedSelectorIds) {
                    for (const note of getCurrentUserNotesForEmbedPdfSelector({
                        selectorId,
                        context: params.context,
                    })) {
                        const existing = currentUserNotes.get(note.id)
                        if (existing) {
                            existing.selectorIds.add(selectorId)
                        } else {
                            currentUserNotes.set(note.id, {
                                note,
                                selectorIds: new Set([selectorId]),
                            })
                        }
                    }
                }
                if (currentUserNotes.size === 0) {
                    return
                }

                const isSharedWithOtherNotes = selectedSelectorIds.some(
                    (selectorId) =>
                        getEmbedPdfNotesForSelector({
                            selectorId,
                            context: params.context,
                        }).some(
                            (note) =>
                                !isCurrentUserNote({
                                    annotation: note,
                                    context: params.context,
                                }),
                        ),
                )
                void (async () => {
                    try {
                        if (
                            isSharedWithOtherNotes &&
                            !(await params.confirmAction(
                                'This highlight is also used in other notes. It will be kept and removed from your own notes.',
                            ))
                        )
                            return
                        const contentEntities =
                            params.context.globalLogic.state.contentEntities
                        await Promise.all(
                            [...currentUserNotes.values()].map(
                                ({ note, selectorIds }) => {
                                    if (
                                        doesEmbedPdfNoteOnlyContainSelectedSelectorReferences(
                                            {
                                                note: note.content,
                                                selectorIds,
                                            },
                                        )
                                    ) {
                                        return params.context.globalLogic.deleteAnnotation(
                                            note.id,
                                        )
                                    }

                                    const targetSelector = [...selectorIds]
                                        .map(
                                            (selectorId) =>
                                                contentEntities[selectorId],
                                        )
                                        .find(
                                            (entity) =>
                                                entity?.type === 'selector',
                                        )
                                    if (!targetSelector) {
                                        throw new Error(
                                            'Selected PDF highlight could not be resolved',
                                        )
                                    }

                                    return params.context.globalLogic.saveNoteToPage(
                                        removeEmbedPdfSelectorReferencesFromNote(
                                            {
                                                note: note.content,
                                                selectorIds,
                                            },
                                        ),
                                        targetSelector.target_id,
                                        note.id,
                                        true,
                                        {
                                            excludedReferenceIds: [
                                                ...selectorIds,
                                            ],
                                        },
                                    )
                                },
                            ),
                        )

                        for (const selectorId of selectedSelectorIds) {
                            if (
                                getEmbedPdfNotesForSelector({
                                    selectorId,
                                    context: params.context,
                                }).length === 0
                            ) {
                                params.context.events.emitDetached({
                                    type: 'removeHighlight',
                                    contentId: selectorId,
                                })
                            }
                        }
                    } catch (error) {
                        params.context.events.emitDetached({
                            type: 'showError',
                            errorCategory: 'red',
                            message:
                                'Failed to remove PDF highlight from your notes: ' +
                                (error as Error).message,
                        })
                    }
                })()
            },
            visible: ({ documentId }) => {
                const annotation = getEmbedPdfCapability<AnnotationCapability>(
                    params.registry,
                    'annotation',
                )
                if (!annotation) {
                    return false
                }

                const annotationScope = annotation.forDocument(documentId)
                const pendingAnnotation =
                    getSelectedPendingEmbedPdfImageAnnotation({
                        annotation: annotationScope,
                        contentEntities: {
                            ...params.context.globalLogic.state.contentEntities,
                            ...params.context.globalLogic.state.contentEntities,
                        },
                    }) ??
                    getSelectedPendingEmbedPdfAnnotation({
                        annotation: annotationScope,
                        pendingSelections:
                            params.pendingPdfImageSelectionsRef?.current,
                    })
                if (pendingAnnotation) {
                    return false
                }

                return (
                    hasSelectedEmbedPdfAnnotations({
                        annotation: annotationScope,
                    }) &&
                    doSelectedEmbedPdfAnnotationsBelongToCurrentUserNotes({
                        annotation: annotationScope,
                        context: params.context,
                    })
                )
            },
        },
    ]
}

function configureEmbedPdfNativeSelectionMenus(params: {
    confirmAction: (message: string) => Promise<boolean>
    registry: PluginRegistry | null
    containerRef: MutableRefObject<HTMLDivElement | null>
    context: PdfDocumentRendererProps['context']
    resolvedDocument: PdfDocumentRendererProps['resolvedDocument']
    activeSelectionRef: MutableRefObject<ActiveEmbedPdfTextSelection | null>
    latestSelectionRef: MutableRefObject<CachedEmbedPdfTextSelection | null>
    pendingNativePdfTextSelectionActionRef: MutableRefObject<PendingEmbedPdfNativeTextSelectionAction | null>
    nativeAnnotationSavePromisesRef: MutableRefObject<
        Map<string, Promise<PersistedEmbedPdfSelector | null>>
    >
    pendingAnnotationAppearancePatchesRef?: MutableRefObject<
        Map<string, PendingEmbedPdfAnnotationAppearancePatch>
    >
    pendingPdfImageSelectionsRef?: MutableRefObject<
        Map<string, PendingEmbedPdfImageSelection>
    >
    onPdfAnnotationStyleMenuRequested?: () => void
    pdfAnnotationColorIdRef: MutableRefObject<number | undefined>
    pdfAnnotationColorRef: MutableRefObject<string | undefined>
    getShiftKeyDown?: () => boolean
}): void {
    const ui = getEmbedPdfCapability<UICapability>(params.registry, 'ui')
    const commands = getEmbedPdfCapability<CommandsCapability>(
        params.registry,
        'commands',
    )
    const schema = ui?.getSchema()
    if (
        !ui ||
        !commands ||
        !schema ||
        Object.keys(schema.selectionMenus).length === 0
    ) {
        return
    }

    for (const command of createEmbedPdfMemexSelectionCommands({
        confirmAction: params.confirmAction,
        registry: params.registry,
        containerRef: params.containerRef,
        context: params.context,
        resolvedDocument: params.resolvedDocument,
        activeSelectionRef: params.activeSelectionRef,
        latestSelectionRef: params.latestSelectionRef,
        pendingNativePdfTextSelectionActionRef:
            params.pendingNativePdfTextSelectionActionRef,
        nativeAnnotationSavePromisesRef: params.nativeAnnotationSavePromisesRef,
        pendingAnnotationAppearancePatchesRef:
            params.pendingAnnotationAppearancePatchesRef,
        pendingPdfImageSelectionsRef: params.pendingPdfImageSelectionsRef,
        onPdfAnnotationStyleMenuRequested:
            params.onPdfAnnotationStyleMenuRequested,
        pdfAnnotationColorIdRef: params.pdfAnnotationColorIdRef,
        pdfAnnotationColorRef: params.pdfAnnotationColorRef,
        getShiftKeyDown: params.getShiftKeyDown,
    })) {
        commands.registerCommand(command)
    }

    ui.mergeSchema({
        selectionMenus: Object.fromEntries(
            Object.entries(schema.selectionMenus).map(([menuId, menu]) => [
                menuId,
                {
                    ...menu,
                    visibilityDependsOn: {
                        itemIds: [
                            PDF_MEMEX_SELECTION_MENU_ITEM_IDS.highlight,
                            PDF_MEMEX_SELECTION_MENU_ITEM_IDS.note,
                            PDF_MEMEX_SELECTION_MENU_ITEM_IDS.ai,
                            PDF_MEMEX_SELECTION_MENU_ITEM_IDS.style,
                            PDF_MEMEX_SELECTION_MENU_ITEM_IDS.delete,
                        ],
                    },
                    items: [
                        {
                            type: 'group',
                            id: `${menuId}-memex-actions`,
                            items: [
                                {
                                    type: 'command-button',
                                    id: PDF_MEMEX_SELECTION_MENU_ITEM_IDS.highlight,
                                    commandId:
                                        PDF_MEMEX_SELECTION_COMMAND_IDS.highlight,
                                    variant: 'icon-text',
                                },
                                {
                                    type: 'command-button',
                                    id: PDF_MEMEX_SELECTION_MENU_ITEM_IDS.note,
                                    commandId:
                                        PDF_MEMEX_SELECTION_COMMAND_IDS.note,
                                    variant: 'icon-text',
                                },
                                {
                                    type: 'command-button',
                                    id: PDF_MEMEX_SELECTION_MENU_ITEM_IDS.ai,
                                    commandId:
                                        PDF_MEMEX_SELECTION_COMMAND_IDS.ai,
                                    variant: 'icon-text',
                                },
                                {
                                    type: 'command-button',
                                    id: PDF_MEMEX_SELECTION_MENU_ITEM_IDS.style,
                                    commandId:
                                        PDF_MEMEX_SELECTION_COMMAND_IDS.style,
                                    variant: 'icon',
                                },
                                {
                                    type: 'command-button',
                                    id: PDF_MEMEX_SELECTION_MENU_ITEM_IDS.delete,
                                    commandId:
                                        PDF_MEMEX_SELECTION_COMMAND_IDS.delete,
                                    variant: 'icon',
                                },
                            ],
                        },
                    ],
                },
            ]),
        ),
    })
}

async function readEmbedPdfTextSelectionData(params: {
    selection: SelectionCapability
    documentId: string
}): Promise<EmbedPdfTextSelectionData> {
    const selectionScope = params.selection.forDocument(params.documentId)
    const formattedSelection = selectionScope.getFormattedSelection()
    const highlightRects = selectionScope.getHighlightRects()
    const boundingRects = selectionScope.getBoundingRects()
    const selectionState = selectionScope.getState()
    const selectedTextParts = await selectionScope.getSelectedText().toPromise()
    const selectedText = selectedTextParts.join('\n').trim()

    return {
        formattedSelection,
        highlightRects,
        boundingRects,
        selectedTextParts,
        selectedText,
        selectionState,
    }
}

export function pushEmbedPdfHighlightAnnotations(params: {
    annotation: EmbedPdfAnnotationCreator
    documentId: string
    annotations: EmbedPdfHighlightAnnotationDraft[]
    isAnnotationReady: boolean
    selectorId: string
}): boolean {
    const annotationScope = params.annotation.forDocument(params.documentId)
    if (params.annotations.length === 0 || !params.isAnnotationReady) {
        return false
    }

    const missingAnnotations: EmbedPdfHighlightAnnotationDraft[] = []
    const annotationUpdates: Array<{
        pageIndex: number
        id: string
        patch: Partial<PdfAnnotationObject>
    }> = []

    for (const annotation of params.annotations) {
        const trackedAnnotation = annotationScope.getAnnotationById(
            annotation.id,
        )
        if (isEmbedPdfTrackedAnnotationDeleted(trackedAnnotation)) {
            missingAnnotations.push(annotation)
            continue
        }
        const existingAnnotation =
            getEmbedPdfTrackedAnnotationObject(trackedAnnotation)

        if (!existingAnnotation) {
            missingAnnotations.push(annotation)
            continue
        }

        const patch = buildEmbedPdfAnnotationSyncPatch({
            current: existingAnnotation,
            target: annotation,
        })
        if (Object.keys(patch).length === 0) {
            continue
        }

        annotationUpdates.push({
            pageIndex: annotation.pageIndex,
            id: annotation.id,
            patch,
        })
    }

    for (const annotation of missingAnnotations) {
        annotationScope.createAnnotation(annotation.pageIndex, annotation)
    }
    if (annotationUpdates.length > 0) {
        annotationScope.updateAnnotations(annotationUpdates)
    }

    return params.annotations.every(
        (annotation) =>
            annotationScope.getAnnotationById(annotation.id) != null,
    )
}

export function updateEmbedPdfSelectorAnnotationsColor(params: {
    annotation: EmbedPdfAnnotationSelectionReader
    selectorId: string
    color: string
}): boolean {
    const annotationsToUpdate = params.annotation
        .getAnnotations()
        .filter(
            (trackedAnnotation) =>
                getPdfAnnotationSelectorId(trackedAnnotation.object) ===
                params.selectorId,
        )
        .map((trackedAnnotation) => ({
            pageIndex: trackedAnnotation.object.pageIndex,
            id: trackedAnnotation.object.id,
            patch: buildEmbedPdfAnnotationColorPatch(
                trackedAnnotation.object,
                params.color,
            ),
        }))
        .filter((annotation) => Object.keys(annotation.patch).length > 0)

    if (annotationsToUpdate.length === 0) {
        return false
    }

    params.annotation.updateAnnotations(annotationsToUpdate)
    return true
}

export function updateSelectedEmbedPdfSelectorAnnotationsColor(params: {
    annotation: EmbedPdfAnnotationSelectionReader
    contentEntities: Record<string, ContentEntity | undefined>
    selectorId: string
    color: string
}): boolean {
    const annotationsToUpdate = getSelectedMemexPdfSelectorTargets({
        annotation: params.annotation,
        contentEntities: params.contentEntities,
    })
        .filter((target) => target.selectorId === params.selectorId)
        .map((target) => ({
            pageIndex: target.annotation.pageIndex,
            id: target.annotation.id,
            patch: buildEmbedPdfAnnotationColorPatch(
                target.annotation,
                params.color,
            ),
        }))
        .filter((annotation) => Object.keys(annotation.patch).length > 0)

    if (annotationsToUpdate.length === 0) {
        return false
    }

    params.annotation.updateAnnotations(annotationsToUpdate)
    return true
}

export function updateSelectedEmbedPdfTextMarkupStyle(params: {
    annotation: EmbedPdfAnnotationSelectionReader
    style: PdfTextMarkupStyle
}): boolean {
    const selectedTextMarkups = params.annotation
        .getSelectedAnnotations()
        .map((trackedAnnotation) => trackedAnnotation.object)
        .filter(isTextMarkupAnnotation)

    if (selectedTextMarkups.length === 0) {
        return false
    }

    const nextType = getPdfTextMarkupSubtype(params.style)
    const annotationUpdates = selectedTextMarkups
        .filter((annotation) => annotation.type !== nextType)
        .map((annotation) => ({
            pageIndex: annotation.pageIndex,
            id: annotation.id,
            patch: {
                type: nextType,
            } as Partial<PdfAnnotationObject>,
        }))

    if (annotationUpdates.length === 0) {
        return true
    }

    params.annotation.updateAnnotations(annotationUpdates)
    return true
}

export function deleteEmbedPdfSelectorAnnotations(params: {
    annotation: EmbedPdfAnnotationSelectionReader
    selectorId: string
}): boolean {
    const existingAnnotations = params.annotation
        .getAnnotations()
        .filter(
            (trackedAnnotation) =>
                getPdfAnnotationSelectorId(trackedAnnotation.object) ===
                params.selectorId,
        )
    if (existingAnnotations.length === 0) {
        return false
    }

    params.annotation.deleteAnnotations(
        existingAnnotations.map((trackedAnnotation) => ({
            pageIndex: trackedAnnotation.object.pageIndex,
            id: trackedAnnotation.object.id,
        })),
    )

    return true
}

function createEmbedPdfNativeHighlightAnnotations(params: {
    annotation: AnnotationCapability
    documentId: string
    annotations: ReturnType<
        typeof buildEmbedPdfHighlightAnnotationsFromMemexSelector
    >
}): boolean {
    const annotationScope = params.annotation.forDocument(params.documentId)
    if (params.annotations.length === 0) {
        return false
    }

    for (const annotation of params.annotations) {
        if (annotationScope.getAnnotationById(annotation.id)) {
            continue
        }
        annotationScope.createAnnotation(annotation.pageIndex, annotation)
    }

    return params.annotations.every(
        (annotation) =>
            annotationScope.getAnnotationById(annotation.id) != null,
    )
}

async function buildImageSelectorFromEmbedPdfRectangle(params: {
    annotation: PdfAnnotationObject
    render: RenderCapability
    documentId: string
    context: PdfDocumentRendererProps['context']
    resolvedDocument: PdfDocumentRendererProps['resolvedDocument']
    targetContentId: string
    selectors: Selector[]
}): Promise<{
    selector: ImageSelectorEntity & { image_id: string }
    imageEntity: ImageContentEntity
    snapshot: EmbedPdfImageSnapshot
}> {
    const snapshot = await renderEmbedPdfAreaSnapshot({
        render: params.render,
        documentId: params.documentId,
        pageIndex: params.annotation.pageIndex,
        rect: params.annotation.rect,
    })
    if (!snapshot) {
        throw new Error('Failed to render PDF rectangle image')
    }

    const imageId = await mapImageContentIdDeterministic({
        bytesBase64: snapshot.bytesBase64,
    })
    const now = Date.now()
    const selector: ImageSelectorEntity & { image_id: string } = {
        id: getPdfAnnotationSelectorIdForPersistence(params.annotation),
        target_id: params.targetContentId,
        type: 'selector',
        selector_type: 'image',
        external_id: getPdfExternalId(params.resolvedDocument.entity),
        color: getPdfAnnotationColorId({
            annotation: params.annotation,
            context: params.context,
        }),
        description: `PDF rectangle on page ${params.annotation.pageIndex + 1}`,
        asset_type: 'embedpdf_rectangle_region',
        image_id: imageId,
        pageStart: params.annotation.pageIndex + 1,
        pageEnd: params.annotation.pageIndex + 1,
        position: {
            selectors: params.selectors,
        },
        created_at: now,
        updated_at: now,
    }
    const imageEntity: ImageContentEntity = {
        id: imageId,
        type: 'image',
        source_url: snapshot.dataUrl,
        description: '',
        created_at: now,
        updated_at: now,
    }

    return { selector, imageEntity, snapshot }
}

function buildDrawingSelectorFromEmbedPdfAnnotation(params: {
    annotation: PdfAnnotationObject
    context: PdfDocumentRendererProps['context']
    resolvedDocument: PdfDocumentRendererProps['resolvedDocument']
    targetContentId: string
    selectors: Selector[]
}): DrawingSelectorEntity {
    const now = Date.now()
    return {
        id: getPdfAnnotationSelectorIdForPersistence(params.annotation),
        target_id: params.targetContentId,
        type: 'selector',
        selector_type: 'drawing',
        external_id: getPdfExternalId(params.resolvedDocument.entity),
        color: getPdfAnnotationColorId({
            annotation: params.annotation,
            context: params.context,
        }),
        description: `PDF drawing on page ${params.annotation.pageIndex + 1}`,
        pageStart: params.annotation.pageIndex + 1,
        pageEnd: params.annotation.pageIndex + 1,
        drawing: {
            opacity:
                getInkOpacityFromSelectors(params.selectors) ??
                ('opacity' in params.annotation &&
                typeof params.annotation.opacity === 'number'
                    ? params.annotation.opacity
                    : 1),
            strokes: getInkStrokesFromSelectors(params.selectors),
        },
        position: {
            selectors: params.selectors,
        },
        created_at: now,
        updated_at: now,
    }
}

function buildTextSelectorFromEmbedPdfAnnotation(params: {
    annotation: PdfAnnotationObject
    context: PdfDocumentRendererProps['context']
    resolvedDocument: PdfDocumentRendererProps['resolvedDocument']
    targetContentId: string
    selectors: Selector[]
    text?: string
}): TextSelectorEntity {
    const now = Date.now()
    const quote = params.text ?? getPdfAnnotationText(params.annotation)
    return {
        id: getPdfAnnotationSelectorIdForPersistence(params.annotation),
        target_id: params.targetContentId,
        type: 'selector',
        selector_type: 'text_selector',
        external_id: getPdfExternalId(params.resolvedDocument.entity),
        color: getPdfAnnotationColorId({
            annotation: params.annotation,
            context: params.context,
        }),
        quote,
        page_number: params.annotation.pageIndex + 1,
        position: {
            selectors: params.selectors,
            pdfMarkupType: getPdfTextMarkupType(params.annotation),
        },
        created_at: now,
        updated_at: now,
    }
}

function buildTextSelectorFromEmbedPdfAnnotations(params: {
    annotations: PdfAnnotationObject[]
    context: PdfDocumentRendererProps['context']
    resolvedDocument: PdfDocumentRendererProps['resolvedDocument']
    targetContentId: string
    text?: string
}): TextSelectorEntity {
    const primaryAnnotation = params.annotations[0]
    if (!primaryAnnotation) {
        throw new Error('No EmbedPDF annotations supplied')
    }

    const regions = params.annotations.flatMap((annotation) =>
        isTextMarkupAnnotation(annotation)
            ? [
                  {
                      ...nativeAnnotationToSelectors(annotation).find(
                          (selector) => selector.type === 'TextRegionSelector',
                      ),
                  },
              ].filter(
                  (
                      selector,
                  ): selector is Extract<
                      ReturnType<typeof nativeAnnotationToSelectors>[number],
                      { type: 'TextRegionSelector' }
                  > => selector?.type === 'TextRegionSelector',
              )
            : [],
    )
    const selectors = [
        ...(params.text
            ? [
                  {
                      type: 'TextQuoteSelector' as const,
                      exact: params.text,
                  },
              ]
            : []),
        {
            type: 'PageSelector' as const,
            index: primaryAnnotation.pageIndex,
        },
        ...(regions.length > 0
            ? [
                  {
                      type: 'TextRegionSelector' as const,
                      regions: regions.flatMap((selector) => selector.regions),
                  },
              ]
            : []),
    ]
    const now = Date.now()
    const quote =
        params.text ||
        params.annotations
            .map((annotation) => getPdfAnnotationText(annotation))
            .find((text) => text.length > 0) ||
        ''
    const selectorId =
        getPdfAnnotationSelectorIdForPersistence(primaryAnnotation)

    return {
        id: selectorId,
        target_id: params.targetContentId,
        type: 'selector',
        selector_type: 'text_selector',
        external_id: getPdfExternalId(params.resolvedDocument.entity),
        color: getPdfAnnotationColorId({
            annotation: primaryAnnotation,
            context: params.context,
        }),
        quote,
        page_number: primaryAnnotation.pageIndex + 1,
        position: {
            selectors,
            pdfMarkupType: getPdfTextMarkupType(primaryAnnotation),
        },
        created_at: now,
        updated_at: now,
    }
}

function isEmbedPdfReferenceableSelector(
    entity: ContentEntity,
): entity is ImageSelectorEntity | DrawingSelectorEntity | TextSelectorEntity {
    return (
        entity.type === 'selector' &&
        (entity.selector_type === 'image' ||
            entity.selector_type === 'drawing' ||
            entity.selector_type === 'text_selector')
    )
}

function stripRelatedEntitiesPayload<
    TSelector extends
        | ImageSelectorEntity
        | DrawingSelectorEntity
        | TextSelectorEntity,
>(selector: TSelector): TSelector {
    const { entities: _entities, ...cleanSelector } = selector as TSelector & {
        entities?: ContentEntity[]
    }
    return cleanSelector as TSelector
}

export async function saveEmbedPdfPaintedAnnotationSelector(params: {
    annotation: PdfAnnotationObject
    annotations?: PdfAnnotationObject[]
    render: RenderCapability | null
    documentId: string
    context: PdfDocumentRendererProps['context']
    resolvedDocument: PdfDocumentRendererProps['resolvedDocument']
    text?: string
    allowMemexSelectorId?: boolean
    appearancePatch?: PendingEmbedPdfAnnotationAppearancePatch
    getAppearancePatch?: () =>
        | PendingEmbedPdfAnnotationAppearancePatch
        | undefined
    skipPersistence?: boolean
    onOptimisticSelector?: (params: {
        selector: PersistedEmbedPdfSelector & { unsaved: true }
        imageEntity: ImageContentEntity | null
    }) => void | Promise<void>
}): Promise<
    ImageSelectorEntity | DrawingSelectorEntity | TextSelectorEntity | null
> {
    if (
        getAnnotationMemexSelectorId(params.annotation) &&
        !params.allowMemexSelectorId
    ) {
        return null
    }
    if (!isPaintedPdfAnnotation(params.annotation)) {
        return null
    }

    const targetContentId = getPdfSelectorTargetContentId(
        params.resolvedDocument.entity,
    )
    await Promise.resolve()
    const appearancePatch =
        params.getAppearancePatch?.() ?? params.appearancePatch
    const annotation = applyEmbedPdfAnnotationAppearancePatch(
        params.annotation,
        appearancePatch,
    )
    const annotations = (params.annotations ?? [params.annotation]).map(
        (annotation) =>
            applyEmbedPdfAnnotationAppearancePatch(annotation, appearancePatch),
    )
    const selectors = nativeAnnotationToSelectors(annotation)
    const selectorsWithText =
        params.text &&
        isTextMarkupAnnotation(annotation) &&
        !selectors.some((selector) => selector.type === 'TextQuoteSelector')
            ? [
                  {
                      type: 'TextQuoteSelector' as const,
                      exact: params.text,
                  },
                  ...selectors,
              ]
            : selectors
    const existingEntity =
        params.context.globalLogic.state.contentEntities?.[annotation.id]
    const shouldUpdateExistingSelector =
        existingEntity?.type === 'selector' &&
        (existingEntity.selector_type === 'image' ||
            existingEntity.selector_type === 'drawing' ||
            existingEntity.selector_type === 'text_selector')

    let selector:
        | ImageSelectorEntity
        | DrawingSelectorEntity
        | TextSelectorEntity
    let imageEntity: ImageContentEntity | null = null
    let snapshot: EmbedPdfImageSnapshot | null = null

    if (isRectLikeAnnotation(annotation)) {
        if (!params.render) {
            throw new Error('EmbedPDF render plugin is unavailable')
        }
        const builtSelector = await buildImageSelectorFromEmbedPdfRectangle({
            annotation,
            render: params.render,
            documentId: params.documentId,
            context: params.context,
            resolvedDocument: params.resolvedDocument,
            targetContentId,
            selectors,
        })
        selector = builtSelector.selector
        imageEntity = builtSelector.imageEntity
        snapshot = builtSelector.snapshot
    } else if (isTextMarkupAnnotation(annotation)) {
        selector = buildTextSelectorFromEmbedPdfAnnotations({
            annotations,
            context: params.context,
            resolvedDocument: params.resolvedDocument,
            targetContentId,
            text: params.text,
        })
    } else {
        selector = buildDrawingSelectorFromEmbedPdfAnnotation({
            annotation,
            context: params.context,
            resolvedDocument: params.resolvedDocument,
            targetContentId,
            selectors,
        })
    }

    if (params.onOptimisticSelector) {
        await params.onOptimisticSelector({
            selector: {
                ...selector,
                unsaved: true,
            },
            imageEntity,
        })
    }

    if (params.skipPersistence) {
        return selector
    }

    const { globalLogic } = params.context
    const rectangleEntities = imageEntity ? [selector, imageEntity] : []
    const previousEntities = globalLogic.state.contentEntities
    globalLogic.addContentEntitiesToCache(rectangleEntities)
    const optimisticEntities = globalLogic.state.contentEntities

    let savedEntity: ContentEntity | undefined
    try {
        const unsavedPdfReference = await buildPdfUnsavedReference({
            entity: params.resolvedDocument.entity,
            document: params.resolvedDocument.document,
            sourceUrl: params.resolvedDocument.sourceUrl,
            uploadPdfSourceForIngestion:
                params.context.bgModules.pageInteractions
                    .uploadPdfSourceForIngestion,
        })
        if (snapshot && imageEntity) {
            // Wait for the local outbox commit. The background module sends
            // the image independently of the selector save.
            await stagePdfImageSnapshot({
                context: params.context,
                imageId: imageEntity.id,
                snapshot,
                sourceUrl: params.resolvedDocument.sourceUrl,
                sourceTitle: params.resolvedDocument.entity.title,
            })
        }

        if (shouldUpdateExistingSelector) {
            await params.context.bgModules.pageInteractions.updateSelector({
                selector,
            })
        } else {
            savedEntity =
                await params.context.bgModules.pageInteractions.saveContentEntity(
                    {
                        data: selector,
                        ...(unsavedPdfReference
                            ? { unsavedReferences: [unsavedPdfReference] }
                            : {}),
                        sourceContentId: targetContentId,
                    },
                )
        }
    } catch (error) {
        for (const { id } of rectangleEntities) {
            const previousEntity = previousEntities[id]
            const optimisticEntity = optimisticEntities[id]
            if (
                optimisticEntity === previousEntity ||
                globalLogic.state.contentEntities[id] !== optimisticEntity
            ) {
                continue
            }
            if (previousEntity) {
                globalLogic.addContentEntitiesToCache([previousEntity])
            } else {
                globalLogic.removeViewerSelectorFromCache(id)
            }
        }
        throw error
    }

    let persistedSelector = selector
    if (savedEntity) {
        const savedRelatedEntities =
            (
                savedEntity as ContentEntity & {
                    entities?: ContentEntity[]
                }
            ).entities ?? []
        const savedRelatedSelector =
            savedRelatedEntities.find(
                (
                    entity,
                ): entity is
                    | ImageSelectorEntity
                    | DrawingSelectorEntity
                    | TextSelectorEntity =>
                    entity.id === selector.id &&
                    isEmbedPdfReferenceableSelector(entity),
            ) ?? null
        if (savedRelatedSelector) {
            persistedSelector = savedRelatedSelector
        } else if (isEmbedPdfReferenceableSelector(savedEntity)) {
            persistedSelector = stripRelatedEntitiesPayload(savedEntity)
        }
        params.context.globalLogic.addContentEntitiesToCache([
            ...savedRelatedEntities,
        ])
    }

    cacheEmbedPdfSelectorReference({
        selector: persistedSelector,
        imageEntity,
        context: params.context,
    })
    return persistedSelector
}

export async function openPdfImageSelectorReference(params: {
    selector: ImageSelectorEntity | DrawingSelectorEntity | TextSelectorEntity
    event: {
        openEditor?: boolean
        addToActiveEditor?: boolean
        addToAi?: boolean
        shiftKey?: boolean
    }
    context: PdfDocumentRendererProps['context']
}): Promise<void> {
    if (params.event.addToActiveEditor === true) {
        params.context.events.emitDetached({
            type: 'selectorReferenceAddRequested',
            selectorId: params.selector.id,
            routing: 'last-active-editor',
            ...(params.event.shiftKey !== undefined
                ? { shiftKey: params.event.shiftKey }
                : {}),
        })
        return
    }

    if (params.event.addToAi) {
        params.context.events.emitDetached({
            type: 'sidebarOpen',
            tab: 'summarize',
            selectorReferenceRouting: 'last-active-editor',
            initEditor: {
                'memex-reference': {
                    contentId: params.selector.id,
                },
            },
        })
        return
    }

    if (params.event.openEditor) {
        params.context.events.emitDetached({
            type: 'selectorReferenceAddRequested',
            selectorId: params.selector.id,
            routing: 'new-note',
            ...(params.event.shiftKey !== undefined
                ? { shiftKey: params.event.shiftKey }
                : {}),
        })
        return
    }

    await savePdfSelectorReferenceAnnotation({
        selector: params.selector,
        context: params.context,
    })
}

export async function finalizeSavedEmbedPdfAnnotationSelector(params: {
    selector: PersistedEmbedPdfSelector | null
    annotation: PdfAnnotationObject
    annotationCapability: Pick<AnnotationCapability, 'forDocument'> | null
    documentId: string
    pendingAction: PendingEmbedPdfNativeTextSelectionAction | null
    cachedSelection: CachedEmbedPdfTextSelection | null
    context: PdfDocumentRendererProps['context']
    nativeEventType: string
    skipReferenceAnnotationSave?: boolean
}): Promise<ReturnType<typeof getNativePdfTextSelectionFollowUp>> {
    if (
        params.selector &&
        params.annotationCapability &&
        isTextMarkupAnnotation(params.annotation)
    ) {
        syncEmbedPdfAnnotationMemexSelectorIds({
            annotation: params.annotationCapability,
            documentId: params.documentId,
            annotations: [params.annotation],
            selectorId: params.selector.id,
        })
    }

    const followUp = getNativePdfTextSelectionFollowUp({
        selector: params.selector,
        annotation: params.annotation,
        documentId: params.documentId,
        pendingAction: params.pendingAction,
        cachedSelection: params.cachedSelection,
    })

    if (!params.selector) {
        return followUp
    }

    if (followUp.followUp === 'reference') {
        await openPdfImageSelectorReference({
            selector: params.selector,
            event: params.pendingAction!,
            context: params.context,
        })
        return followUp
    }

    if (
        params.skipReferenceAnnotationSave !== true &&
        params.nativeEventType === 'create' &&
        params.selector.selector_type === 'text_selector' &&
        isTextMarkupAnnotation(params.annotation)
    ) {
        await savePdfSelectorReferenceAnnotation({
            selector: params.selector,
            context: params.context,
        })
    }

    return followUp
}

export async function finalizeEmbedPdfTextSelectionCreation(params: {
    selection: Pick<SelectionCapability, 'forDocument'>
    documentId: string
    selector: TextSelectorEntity
    event: {
        openEditor?: boolean
        addToActiveEditor?: boolean
        addToAi?: boolean
        shiftKey?: boolean
    }
    context: PdfDocumentRendererProps['context']
}): Promise<void> {
    const clearSelection = () =>
        params.selection.forDocument(params.documentId).clear()

    if (params.event.addToActiveEditor === true) {
        params.context.events.emitDetached({
            type: 'selectorReferenceAddRequested',
            selectorId: params.selector.id,
            routing: 'last-active-editor',
            ...(params.event.shiftKey !== undefined
                ? { shiftKey: params.event.shiftKey }
                : {}),
        })
        clearSelection()
        return
    }

    if (params.event.addToAi) {
        params.context.events.emitDetached({
            type: 'sidebarOpen',
            tab: 'summarize',
            selectorReferenceRouting: 'last-active-editor',
            initEditor: {
                'memex-reference': {
                    contentId: params.selector.id,
                },
            },
        })
        clearSelection()
        return
    }

    if (params.event.openEditor) {
        params.context.events.emitDetached({
            type: 'selectorReferenceAddRequested',
            selectorId: params.selector.id,
            routing: 'new-note',
            ...(params.event.shiftKey !== undefined
                ? { shiftKey: params.event.shiftKey }
                : {}),
        })
        clearSelection()
        return
    }

    clearSelection()

    await savePdfSelectorReferenceAnnotation({
        selector: params.selector,
        context: params.context,
    })
}

export function updatePendingEmbedPdfImageSelection(params: {
    pendingSelections: Map<string, PendingEmbedPdfImageSelection>
    annotation: PdfAnnotationObject
    documentId: string
    annotationScope: {
        selectAnnotation(pageIndex: number, annotationId: string): void
    }
    rect: PdfSelectionClientRect | null
    container: HTMLElement | null
    scroll: ScrollCapability | null
    viewport: ViewportCapability | null
    context: PdfDocumentRendererProps['context']
}): void {
    const selectionId = params.annotation.id
    const isExistingSelection = params.pendingSelections.has(selectionId)
    const existingSelection = params.pendingSelections.get(selectionId)
    const selection: PendingEmbedPdfImageSelection = {
        selectionId,
        documentId: params.documentId,
        annotation: params.annotation,
        hasBeenSelected: existingSelection?.hasBeenSelected,
    }
    params.pendingSelections.set(selectionId, selection)

    if (!isExistingSelection) {
        params.annotationScope.selectAnnotation(
            params.annotation.pageIndex,
            params.annotation.id,
        )
    }

    if (!params.rect) {
        return
    }

    params.context.events.emitDetached({
        type: isExistingSelection
            ? 'pdfImageSelectionMoved'
            : 'pdfImageSelectionStarted',
        selectionId,
        rect: params.rect,
        getLiveRect: () =>
            params.container && params.scroll && params.viewport
                ? getEmbedPdfAnnotationClientRect({
                      container: params.container,
                      documentId: params.documentId,
                      annotation: params.annotation,
                      scroll: params.scroll,
                      viewport: params.viewport,
                  })
                : null,
        contextElement: params.container,
    })
}

export function dismissPendingEmbedPdfImageSelectionsAfterNativeDeselection(params: {
    pendingSelections: Map<string, PendingEmbedPdfImageSelection>
    selectedUids: string[]
    annotation: Pick<AnnotationCapability, 'forDocument'>
    documentId: string
    events: PdfDocumentRendererProps['context']['events']
}): void {
    const selectedUidSet = new Set(params.selectedUids)

    for (const pendingSelection of params.pendingSelections.values()) {
        if (pendingSelection.documentId !== params.documentId) {
            continue
        }

        if (selectedUidSet.has(pendingSelection.annotation.id)) {
            pendingSelection.hasBeenSelected = true
            continue
        }

        if (!pendingSelection.hasBeenSelected) {
            continue
        }

        params.pendingSelections.delete(pendingSelection.selectionId)
        params.annotation
            .forDocument(pendingSelection.documentId)
            .deleteAnnotation(
                pendingSelection.annotation.pageIndex,
                pendingSelection.annotation.id,
            )
        params.events.emitDetached({
            type: 'pdfImageSelectionDismissed',
            selectionId: pendingSelection.selectionId,
        })
    }
}

export function dismissPendingEmbedPdfImageSelections(params: {
    pendingSelections: Map<string, PendingEmbedPdfImageSelection>
    events: PdfDocumentRendererProps['context']['events']
}): boolean {
    const selectionIds = Array.from(params.pendingSelections.keys())
    if (selectionIds.length === 0) {
        return false
    }

    for (const selectionId of selectionIds) {
        params.events.emitDetached({
            type: 'pdfImageSelectionDismissed',
            selectionId,
        })
    }
    return true
}

function createEmbedPdfHighlightSentinel(selectorId: string): HighlightElement {
    const sentinel = document.createElement(
        'memex-embedpdf-highlight',
    ) as HighlightElement
    sentinel.dataset.contentId = selectorId
    return sentinel
}

async function renderEmbedPdfSelector(params: {
    registry: PluginRegistry | null
    selector: SelectorEntity
    colorValue: string
    isAnnotationReady: (documentId: string) => boolean
}): Promise<ViewerRenderSelectorResult> {
    if (
        params.selector.selector_type !== 'text_selector' &&
        params.selector.selector_type !== 'image' &&
        params.selector.selector_type !== 'drawing'
    ) {
        return { status: 'not-applicable' }
    }

    const annotation = getEmbedPdfCapability<AnnotationCapability>(
        params.registry,
        'annotation',
    )
    const documentManager = getEmbedPdfCapability<DocumentManagerCapability>(
        params.registry,
        'document-manager',
    )
    const documentId = getEmbedPdfActiveDocumentId({
        documentManager,
    })
    if (!annotation || !documentId) {
        return { status: 'pending' }
    }

    const annotations = buildEmbedPdfAnnotationsFromMemexSelector({
        selector: params.selector,
        colorValue: params.colorValue,
    })

    const didRender = pushEmbedPdfHighlightAnnotations({
        annotation,
        documentId,
        annotations,
        isAnnotationReady: params.isAnnotationReady(documentId),
        selectorId: params.selector.id,
    })

    return didRender
        ? {
              status: 'rendered',
              highlights: [createEmbedPdfHighlightSentinel(params.selector.id)],
          }
        : { status: 'pending' }
}

function createEmbedPdfViewerAnnotationIntegration(params: {
    getRegistry: () => PluginRegistry | null
    isAnnotationReady: (documentId: string) => boolean
}): ViewerAnnotationIntegration {
    return {
        viewerKey: 'embedpdf',
        anchor: async () => {
            throw new Error('EmbedPDF selector rendering is annotation-based')
        },
        describe: async () => [],
        renderSelector: ({ selector }) => {
            // A chat citation has no position in the PDF; the reader finds
            // and highlights it when it is opened (scrollEmbedPdfToTextChunk).
            // The page has no DOM text to anchor it in.
            if (selector.selector_type === 'text_chunk') {
                return { status: 'pending' }
            }
            if (
                selector.selector_type !== 'text_selector' &&
                selector.selector_type !== 'image' &&
                selector.selector_type !== 'drawing'
            ) {
                return { status: 'not-applicable' }
            }

            return renderEmbedPdfSelector({
                registry: params.getRegistry(),
                selector,
                colorValue: selector.colorValue,
                isAnnotationReady: params.isAnnotationReady,
            })
        },
    }
}

function getEmbedPdfViewportElement(container: HTMLElement): HTMLElement {
    const host = container.querySelector('embedpdf-container') as
        | (HTMLElement & { shadowRoot?: ShadowRoot | null })
        | null
    const shadowRoot = host?.shadowRoot
    if (!shadowRoot) {
        return container
    }

    const scrollCandidate = Array.from(
        shadowRoot.querySelectorAll<HTMLElement>('*'),
    ).find((element) => {
        const style = window.getComputedStyle(element)
        const scrollsVertically =
            style.overflowY === 'auto' || style.overflowY === 'scroll'
        return (
            element.clientHeight > 0 &&
            (scrollsVertically ||
                element.scrollHeight > element.clientHeight + 1)
        )
    })
    const documentContent =
        shadowRoot.querySelector<HTMLElement>('#document-content')

    return scrollCandidate ?? documentContent ?? container
}

function getTouchDistance(touches: TouchList): number | null {
    if (touches.length < 2) {
        return null
    }

    const first = touches[0]
    const second = touches[1]
    return Math.hypot(
        second.clientX - first.clientX,
        second.clientY - first.clientY,
    )
}

function getTouchZoomCenter(
    element: HTMLElement,
    touches: TouchList,
): { vx: number; vy: number } | null {
    if (touches.length < 2) {
        return null
    }

    const first = touches[0]
    const second = touches[1]
    const elementRect = element.getBoundingClientRect()
    return {
        vx: (first.clientX + second.clientX) / 2 - elementRect.left,
        vy: (first.clientY + second.clientY) / 2 - elementRect.top,
    }
}

function getTouchClientCenter(
    touches: TouchList,
): { x: number; y: number } | null {
    if (touches.length < 2) {
        return null
    }

    const first = touches[0]
    const second = touches[1]
    return {
        x: (first.clientX + second.clientX) / 2,
        y: (first.clientY + second.clientY) / 2,
    }
}

export function setupEmbedPdfPinchZoomGestures(params: {
    element: HTMLElement
    zoom: ZoomCapability
    viewport?: ViewportCapability | null
    getIsNavigationLocked?: () => boolean
    getDocumentId: () => string | null
}): () => void {
    let pinchState: EmbedPdfPinchZoomState | null = null

    const handleTouchStart = (event: TouchEvent) => {
        if (params.getIsNavigationLocked?.() === true) {
            pinchState = null
            return
        }

        const startDistance = getTouchDistance(event.touches)
        if (startDistance == null || startDistance <= 0) {
            pinchState = null
            return
        }

        const documentId = params.getDocumentId()
        if (!documentId) {
            pinchState = null
            return
        }

        const center = getTouchClientCenter(event.touches)
        if (!center) {
            pinchState = null
            return
        }

        pinchState = {
            documentId,
            startDistance,
            startZoom: params.zoom.forDocument(documentId).getState()
                .currentZoomLevel,
            previousCenter: center,
        }
    }

    const handleTouchMove = (event: TouchEvent) => {
        if (
            !pinchState ||
            event.touches.length < 2 ||
            params.getIsNavigationLocked?.() === true
        ) {
            return
        }

        const currentDistance = getTouchDistance(event.touches)
        const center = getTouchZoomCenter(params.element, event.touches)
        const clientCenter = getTouchClientCenter(event.touches)
        if (
            currentDistance == null ||
            currentDistance <= 0 ||
            !center ||
            !clientCenter ||
            pinchState.startDistance <= 0
        ) {
            return
        }

        if (event.cancelable) {
            event.preventDefault()
        }

        const nextZoom =
            clampPdfZoomPercent(
                pinchState.startZoom *
                    (currentDistance / pinchState.startDistance) *
                    100,
            ) / 100
        params.zoom
            .forDocument(pinchState.documentId)
            .requestZoom(nextZoom, center)

        const viewportScope = params.viewport?.forDocument(
            pinchState.documentId,
        )
        if (viewportScope) {
            const metrics = viewportScope.getMetrics()
            viewportScope.scrollTo({
                x:
                    metrics.scrollLeft -
                    (clientCenter.x - pinchState.previousCenter.x),
                y:
                    metrics.scrollTop -
                    (clientCenter.y - pinchState.previousCenter.y),
            })
        }
        pinchState.previousCenter = clientCenter
    }

    const resetPinchState = () => {
        pinchState = null
    }

    const touchStartOptions: AddEventListenerOptions = {
        passive: true,
    }
    const touchMoveOptions: AddEventListenerOptions = {
        passive: false,
    }
    const touchEndOptions: AddEventListenerOptions = {
        passive: true,
    }

    params.element.addEventListener('touchstart', handleTouchStart, {
        ...touchStartOptions,
    })
    params.element.addEventListener('touchmove', handleTouchMove, {
        ...touchMoveOptions,
    })
    params.element.addEventListener('touchend', resetPinchState, {
        ...touchEndOptions,
    })
    params.element.addEventListener('touchcancel', resetPinchState, {
        ...touchEndOptions,
    })

    return () => {
        resetPinchState()
        params.element.removeEventListener(
            'touchstart',
            handleTouchStart,
            touchStartOptions,
        )
        params.element.removeEventListener(
            'touchmove',
            handleTouchMove,
            touchMoveOptions,
        )
        params.element.removeEventListener(
            'touchend',
            resetPinchState,
            touchEndOptions,
        )
        params.element.removeEventListener(
            'touchcancel',
            resetPinchState,
            touchEndOptions,
        )
    }
}

function getEmbedPdfTextSelectionClientRect(params: {
    container: HTMLElement
    documentId: string
    placement: {
        pageIndex: number
        rect: EmbedPdfGeometryRect
        isVisible: boolean
    }
    scroll: ScrollCapability
    viewport: ViewportCapability
}) {
    const viewportRect = params.scroll
        .forDocument(params.documentId)
        .getRectPositionForPage(
            params.placement.pageIndex,
            params.placement.rect,
        )
    if (!viewportRect) {
        return null
    }

    const metrics = params.viewport.forDocument(params.documentId).getMetrics()
    const viewportElementRect = getEmbedPdfViewportElement(
        params.container,
    ).getBoundingClientRect()
    const left =
        viewportElementRect.left + viewportRect.origin.x - metrics.scrollLeft
    const top =
        viewportElementRect.top + viewportRect.origin.y - metrics.scrollTop
    const width = viewportRect.size.width
    const height = viewportRect.size.height

    return {
        x: left,
        y: top,
        left,
        top,
        right: left + width,
        bottom: top + height,
        width,
        height,
    }
}

function getEmbedPdfPageRectClientRect(params: {
    container: HTMLElement
    documentId: string
    pageIndex: number
    rect: Rect
    scroll: ScrollCapability
    viewport: ViewportCapability
}): PdfSelectionClientRect | null {
    const viewportRect = params.scroll
        .forDocument(params.documentId)
        .getRectPositionForPage(params.pageIndex, params.rect)
    if (!viewportRect) {
        return null
    }

    const metrics = params.viewport.forDocument(params.documentId).getMetrics()
    const viewportElementRect = getEmbedPdfViewportElement(
        params.container,
    ).getBoundingClientRect()
    const left =
        viewportElementRect.left + viewportRect.origin.x - metrics.scrollLeft
    const top =
        viewportElementRect.top + viewportRect.origin.y - metrics.scrollTop
    const width = viewportRect.size.width
    const height = viewportRect.size.height

    return {
        x: left,
        y: top,
        left,
        top,
        right: left + width,
        bottom: top + height,
        width,
        height,
    }
}

function isEmbedPdfNavigableLinkAnnotation(
    annotation: PdfAnnotationObject,
): annotation is EmbedPdfNavigableLinkAnnotation {
    return (
        annotation.type === PdfAnnotationSubtype.LINK &&
        annotation.target != null
    )
}

function isClientPointInsideRect(params: {
    clientX: number
    clientY: number
    rect: Pick<PdfSelectionClientRect, 'left' | 'top' | 'right' | 'bottom'>
}): boolean {
    return (
        params.clientX >= params.rect.left &&
        params.clientX <= params.rect.right &&
        params.clientY >= params.rect.top &&
        params.clientY <= params.rect.bottom
    )
}

function getEmbedPdfLinkAnnotationAtClientPoint(params: {
    annotation: AnnotationCapability
    container: HTMLElement
    documentId: string
    scroll: ScrollCapability
    viewport: ViewportCapability
    clientX: number
    clientY: number
}): EmbedPdfNavigableLinkAnnotation | null {
    const annotationScope = params.annotation.forDocument(params.documentId)
    const linkAnnotations = annotationScope
        .getAnnotations()
        .map((trackedAnnotation) => trackedAnnotation.object)
        .filter(isEmbedPdfNavigableLinkAnnotation)

    for (let index = linkAnnotations.length - 1; index >= 0; index -= 1) {
        const linkAnnotation = linkAnnotations[index]
        const rect = getEmbedPdfPageRectClientRect({
            container: params.container,
            documentId: params.documentId,
            pageIndex: linkAnnotation.pageIndex,
            rect: linkAnnotation.rect,
            scroll: params.scroll,
            viewport: params.viewport,
        })
        if (
            rect &&
            isClientPointInsideRect({
                clientX: params.clientX,
                clientY: params.clientY,
                rect,
            })
        ) {
            return linkAnnotation
        }
    }

    return null
}

function setupEmbedPdfLinkClickNavigation(params: {
    element: HTMLElement
    container: HTMLElement
    annotation: AnnotationCapability
    selection: SelectionCapability
    scroll: ScrollCapability
    viewport: ViewportCapability
    getDocumentId: () => string | null
}): () => void {
    let pointerDownLink: {
        documentId: string
        annotationId: string
        clientX: number
        clientY: number
    } | null = null

    const getLinkAtEventPoint = (
        event: Pick<MouseEvent, 'clientX' | 'clientY'>,
    ) => {
        const documentId = params.getDocumentId()
        if (!documentId) {
            return null
        }

        const linkAnnotation = getEmbedPdfLinkAnnotationAtClientPoint({
            annotation: params.annotation,
            container: params.container,
            documentId,
            scroll: params.scroll,
            viewport: params.viewport,
            clientX: event.clientX,
            clientY: event.clientY,
        })
        return linkAnnotation ? { documentId, linkAnnotation } : null
    }

    const handlePointerDown = (event: PointerEvent) => {
        if (event.button !== 0) {
            pointerDownLink = null
            return
        }

        const linkAtPoint = getLinkAtEventPoint(event)
        pointerDownLink = linkAtPoint
            ? {
                  documentId: linkAtPoint.documentId,
                  annotationId: linkAtPoint.linkAnnotation.id,
                  clientX: event.clientX,
                  clientY: event.clientY,
              }
            : null
    }

    const resetPointerDownLink = () => {
        pointerDownLink = null
    }

    const handleClick = (event: MouseEvent) => {
        if (!pointerDownLink) {
            return
        }

        const movementPx = Math.hypot(
            event.clientX - pointerDownLink.clientX,
            event.clientY - pointerDownLink.clientY,
        )
        if (movementPx > PDF_LINK_CLICK_MAX_MOVEMENT_PX) {
            resetPointerDownLink()
            return
        }

        const linkAtPoint = getLinkAtEventPoint(event)
        if (
            !linkAtPoint ||
            linkAtPoint.documentId !== pointerDownLink.documentId ||
            linkAtPoint.linkAnnotation.id !== pointerDownLink.annotationId
        ) {
            resetPointerDownLink()
            return
        }

        const annotationScope = params.annotation.forDocument(
            linkAtPoint.documentId,
        )
        params.selection.forDocument(linkAtPoint.documentId).clear()
        annotationScope.deselectAnnotation()
        annotationScope.navigateTarget(linkAtPoint.linkAnnotation.target)
        resetPointerDownLink()

        if (event.cancelable) {
            event.preventDefault()
        }
        event.stopImmediatePropagation()
    }

    const listenerOptions: AddEventListenerOptions = { capture: true }
    params.element.addEventListener(
        'pointerdown',
        handlePointerDown,
        listenerOptions,
    )
    params.element.addEventListener(
        'pointercancel',
        resetPointerDownLink,
        listenerOptions,
    )
    params.element.addEventListener('click', handleClick, listenerOptions)

    return () => {
        resetPointerDownLink()
        params.element.removeEventListener(
            'pointerdown',
            handlePointerDown,
            listenerOptions,
        )
        params.element.removeEventListener(
            'pointercancel',
            resetPointerDownLink,
            listenerOptions,
        )
        params.element.removeEventListener(
            'click',
            handleClick,
            listenerOptions,
        )
    }
}

function trackEmbedPdfTextSelection(params: {
    registry: PluginRegistry
    activeSelectionRef: MutableRefObject<ActiveEmbedPdfTextSelection | null>
    onSelectionDataChanged?: (
        selection: CachedEmbedPdfTextSelection | null,
    ) => void
}): () => void {
    const selection = getEmbedPdfCapability<SelectionCapability>(
        params.registry,
        'selection',
    )
    if (!selection) {
        return () => {}
    }

    const selectionCleanup = selection.onSelectionChange((event) => {
        if (!event.selection) {
            if (
                params.activeSelectionRef.current?.documentId ===
                event.documentId
            ) {
                params.activeSelectionRef.current = null
            }
            params.onSelectionDataChanged?.(null)
            return
        }

        void readEmbedPdfTextSelectionData({
            selection,
            documentId: event.documentId,
        })
            .then((data) => {
                if (!data.selectedText.trim()) {
                    if (
                        params.activeSelectionRef.current?.documentId ===
                        event.documentId
                    ) {
                        params.activeSelectionRef.current = null
                    }
                    params.onSelectionDataChanged?.(null)
                    return
                }

                params.activeSelectionRef.current = {
                    selectionId: `embedpdf-text-selection:${event.documentId}`,
                    documentId: event.documentId,
                }
                params.onSelectionDataChanged?.({
                    documentId: event.documentId,
                    data,
                })
            })
            .catch(() => undefined)
    })

    return () => {
        selectionCleanup()
        params.activeSelectionRef.current = null
        params.onSelectionDataChanged?.(null)
    }
}

function getEmbedPdfAnnotationClientRect(params: {
    container: HTMLElement
    documentId: string
    annotation: PdfAnnotationObject
    scroll: ScrollCapability
    viewport: ViewportCapability
}) {
    return getEmbedPdfTextSelectionClientRect({
        container: params.container,
        documentId: params.documentId,
        placement: {
            pageIndex: params.annotation.pageIndex,
            rect: params.annotation.rect,
            isVisible: true,
        },
        scroll: params.scroll,
        viewport: params.viewport,
    })
}

function getEmbedPdfAnnotationToolId(
    mode: PdfDocumentRendererProps['pdfAnnotationEditorMode'],
): string | null {
    if (mode === 'ink') {
        return 'ink'
    }
    if (mode === 'stamp') {
        return 'stamp'
    }
    return null
}

function applyEmbedPdfAnnotationEditorState(params: {
    registry: PluginRegistry | null
    mode: PdfDocumentRendererProps['pdfAnnotationEditorMode']
    color: string | undefined
}) {
    const annotation = getEmbedPdfCapability<AnnotationCapability>(
        params.registry,
        'annotation',
    )
    if (!annotation) {
        return
    }

    applyEmbedPdfAnnotationColorDefaults(params.registry, params.color)

    const toolId = getEmbedPdfAnnotationToolId(params.mode)
    annotation.setActiveTool(toolId)
}

function applyEmbedPdfAnnotationColorDefaults(
    registry: PluginRegistry | null,
    color: string | undefined,
) {
    const annotation = getEmbedPdfCapability<AnnotationCapability>(
        registry,
        'annotation',
    )
    if (!annotation) {
        return
    }

    annotation.setToolDefaults('square', {
        opacity: PDF_IMAGE_SELECTION_OPACITY,
        strokeWidth: PDF_IMAGE_SELECTION_STROKE_WIDTH,
        color: PDF_TRANSPARENT_ANNOTATION_FILL,
        strokeStyle: PdfAnnotationBorderStyle.SOLID,
        ...(color ? { strokeColor: color } : {}),
    })

    if (!color) {
        return
    }

    for (const toolId of PDF_COLORABLE_TOOL_IDS) {
        if (toolId === 'square') {
            continue
        }

        if (toolId === 'freeText') {
            annotation.setToolDefaults(toolId, {
                color: PDF_TRANSPARENT_ANNOTATION_FILL,
                backgroundColor: PDF_TRANSPARENT_ANNOTATION_FILL,
                fontColor: color,
            })
            continue
        }

        if (PDF_SHAPE_TOOL_IDS.includes(toolId)) {
            annotation.setToolDefaults(toolId, {
                color: PDF_TRANSPARENT_ANNOTATION_FILL,
                strokeWidth: PDF_IMAGE_SELECTION_STROKE_WIDTH,
                strokeColor: color,
            })
            continue
        }

        annotation.setToolDefaults(toolId, {
            color,
            strokeColor: color,
        })
    }
}

export function createEmbedPdfViewerConfig(
    pdfObjectUrl: string,
): PDFViewerConfig {
    return {
        src: pdfObjectUrl,
        wasmUrl: embedPdfWasmUrl,
        worker: false,
        tabBar: 'never',
        disabledCategories: PDF_DISABLED_CATEGORIES,
        fonts: {
            ui: null,
            signature: null,
        },
        theme: {
            preference: 'system',
        },
        zoom: {
            defaultZoomLevel: ZoomMode.FitWidth,
            minZoom: PDF_ZOOM_MIN_PERCENT / 100,
            maxZoom: PDF_ZOOM_MAX_PERCENT / 100,
            zoomStep: 0.1,
        },
        annotations: {
            annotationAuthor: 'Memex',
            autoCommit: true,
            tools: [
                {
                    id: 'highlight',
                    behavior: {
                        deactivateToolAfterCreate: false,
                    },
                },
                {
                    id: 'circle',
                    clickBehavior: {
                        enabled: false,
                        defaultSize: { width: 100, height: 100 },
                    },
                },
                {
                    id: 'square',
                    clickBehavior: {
                        enabled: false,
                        defaultSize: { width: 100, height: 100 },
                    },
                },
                {
                    id: 'line',
                    clickBehavior: {
                        enabled: false,
                        defaultLength: 100,
                    },
                },
                {
                    id: 'lineArrow',
                    clickBehavior: {
                        enabled: false,
                        defaultLength: 100,
                    },
                },
            ],
        },
        pan: {
            defaultMode: 'mobile',
        },
    }
}

function buildEmbedPdfAnnotationColorPatch(
    annotation: PdfAnnotationObject,
    color: string,
) {
    const patch: Partial<
        Record<
            'color' | 'strokeColor' | 'backgroundColor' | 'fontColor',
            string
        >
    > = {}

    switch (annotation.type) {
        case PdfAnnotationSubtype.HIGHLIGHT:
        case PdfAnnotationSubtype.UNDERLINE:
        case PdfAnnotationSubtype.STRIKEOUT:
        case PdfAnnotationSubtype.SQUIGGLY:
            patch.color = color
            patch.strokeColor = color
            break
        case PdfAnnotationSubtype.TEXT:
        case PdfAnnotationSubtype.STAMP:
            patch.color = color
            break
        case PdfAnnotationSubtype.INK:
        case PdfAnnotationSubtype.LINE:
        case PdfAnnotationSubtype.POLYLINE:
        case PdfAnnotationSubtype.POLYGON:
        case PdfAnnotationSubtype.SQUARE:
        case PdfAnnotationSubtype.CIRCLE:
            patch.color = PDF_TRANSPARENT_ANNOTATION_FILL
            patch.strokeColor = color
            break
        case PdfAnnotationSubtype.FREETEXT:
            patch.color = PDF_TRANSPARENT_ANNOTATION_FILL
            patch.backgroundColor = PDF_TRANSPARENT_ANNOTATION_FILL
            patch.fontColor = color
            break
        default:
            break
    }

    return patch
}

function getEmbedPdfTrackedAnnotationObject(
    trackedAnnotation: unknown,
): PdfAnnotationObject | null {
    if (
        trackedAnnotation != null &&
        typeof trackedAnnotation === 'object' &&
        'object' in trackedAnnotation &&
        trackedAnnotation.object != null
    ) {
        return trackedAnnotation.object as PdfAnnotationObject
    }

    return null
}

function isEmbedPdfTrackedAnnotationDeleted(
    trackedAnnotation: unknown,
): boolean {
    return (
        trackedAnnotation != null &&
        typeof trackedAnnotation === 'object' &&
        'commitState' in trackedAnnotation &&
        trackedAnnotation.commitState === 'deleted'
    )
}

function buildEmbedPdfAnnotationSyncPatch(params: {
    current: PdfAnnotationObject
    target: EmbedPdfHighlightAnnotationDraft
}): Partial<PdfAnnotationObject> {
    const patch: Record<string, unknown> = {}

    if ('strokeColor' in params.target && params.target.strokeColor != null) {
        const nextColor = params.target.strokeColor

        switch (params.current.type) {
            case PdfAnnotationSubtype.HIGHLIGHT:
            case PdfAnnotationSubtype.UNDERLINE:
            case PdfAnnotationSubtype.STRIKEOUT:
            case PdfAnnotationSubtype.SQUIGGLY:
                if (
                    ('color' in params.current &&
                        params.current.color !== nextColor) ||
                    (!('color' in params.current) &&
                        (!('strokeColor' in params.current) ||
                            params.current.strokeColor !== nextColor))
                ) {
                    patch.color = nextColor
                }
                if (
                    !('strokeColor' in params.current) ||
                    params.current.strokeColor !== nextColor
                ) {
                    patch.strokeColor = nextColor
                }
                break
            case PdfAnnotationSubtype.TEXT:
                if (
                    ('color' in params.current &&
                        params.current.color !== nextColor) ||
                    (!('color' in params.current) &&
                        (!('strokeColor' in params.current) ||
                            params.current.strokeColor !== nextColor))
                ) {
                    patch.color = nextColor
                }
                if (
                    !('strokeColor' in params.current) ||
                    params.current.strokeColor !== nextColor
                ) {
                    patch.strokeColor = nextColor
                }
                break
            case PdfAnnotationSubtype.INK:
            case PdfAnnotationSubtype.LINE:
            case PdfAnnotationSubtype.POLYLINE:
            case PdfAnnotationSubtype.POLYGON:
            case PdfAnnotationSubtype.SQUARE:
            case PdfAnnotationSubtype.CIRCLE:
                if (
                    !('color' in params.current) ||
                    params.current.color !== PDF_TRANSPARENT_ANNOTATION_FILL
                ) {
                    patch.color = PDF_TRANSPARENT_ANNOTATION_FILL
                }
                if (
                    !('strokeColor' in params.current) ||
                    params.current.strokeColor !== nextColor
                ) {
                    patch.strokeColor = nextColor
                }
                break
            default:
                break
        }
    }

    if (params.current.type === PdfAnnotationSubtype.FREETEXT) {
        if (
            'color' in params.target &&
            params.target.color != null &&
            (!('color' in params.current) ||
                params.current.color !== params.target.color)
        ) {
            patch.color = params.target.color
        }
        if (
            'backgroundColor' in params.target &&
            params.target.backgroundColor != null &&
            (!('backgroundColor' in params.current) ||
                params.current.backgroundColor !==
                    params.target.backgroundColor)
        ) {
            patch.backgroundColor = params.target.backgroundColor
        }
    }

    if (
        'fontColor' in params.target &&
        params.target.fontColor != null &&
        (!('fontColor' in params.current) ||
            params.current.fontColor !== params.target.fontColor)
    ) {
        patch.fontColor = params.target.fontColor
    }

    return patch as Partial<PdfAnnotationObject>
}

function applyEmbedPdfZoomPercent(
    registry: PluginRegistry | null,
    zoomPercent: number | null | undefined,
) {
    if (zoomPercent == null) {
        return
    }

    const zoom = getEmbedPdfCapability<ZoomCapability>(registry, 'zoom')
    zoom?.requestZoom(clampPdfZoomPercent(zoomPercent) / 100)
}

export function padPdfViewportRect(
    rect: PdfViewportRect,
    padding: number,
): PdfViewportRect {
    const normalizedPadding =
        Number.isFinite(padding) && padding > 0 ? padding : 0

    return {
        left: rect.left - normalizedPadding,
        top: rect.top - normalizedPadding,
        width: rect.width + normalizedPadding * 2,
        height: rect.height + normalizedPadding * 2,
    }
}

export function getManualImageSelectionRect(params: {
    startPoint: PdfViewportPoint
    currentPoint: PdfViewportPoint
    moveLock?: ManualImageSelectionMoveLock | null
}): PdfViewportRect {
    if (params.moveLock) {
        return {
            left: params.currentPoint.x - params.moveLock.pointerOffset.x,
            top: params.currentPoint.y - params.moveLock.pointerOffset.y,
            width: params.moveLock.width,
            height: params.moveLock.height,
        }
    }

    const left = Math.min(params.startPoint.x, params.currentPoint.x)
    const top = Math.min(params.startPoint.y, params.currentPoint.y)

    return {
        left,
        top,
        width: Math.abs(params.currentPoint.x - params.startPoint.x),
        height: Math.abs(params.currentPoint.y - params.startPoint.y),
    }
}

export function getMovedManualImageSelectionRect(params: {
    currentPoint: PdfViewportPoint
    pointerOffset: PdfViewportPoint
    width: number
    height: number
    pageWidth: number
    pageHeight: number
}): PdfViewportRect {
    const left = params.currentPoint.x - params.pointerOffset.x
    const top = params.currentPoint.y - params.pointerOffset.y
    const maxLeft = Math.max(0, params.pageWidth - params.width)
    const maxTop = Math.max(0, params.pageHeight - params.height)

    return {
        left: Math.min(maxLeft, Math.max(0, left)),
        top: Math.min(maxTop, Math.max(0, top)),
        width: params.width,
        height: params.height,
    }
}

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

export function getPdfCanvasOutputScale(params: {
    viewportWidth: number
    viewportHeight: number
    devicePixelRatio?: number
}): PdfCanvasOutputScale {
    const devicePixelRatio = Math.max(
        1,
        Number.isFinite(params.devicePixelRatio ?? NaN)
            ? params.devicePixelRatio!
            : window.devicePixelRatio || 1,
    )
    const maxPixelScale =
        params.viewportWidth > 0 && params.viewportHeight > 0
            ? Math.sqrt(
                  PDF_CANVAS_MAX_PIXELS /
                      (params.viewportWidth * params.viewportHeight),
              )
            : devicePixelRatio
    const maxDimensionScale =
        params.viewportWidth > 0 && params.viewportHeight > 0
            ? Math.min(
                  PDF_CANVAS_MAX_DIMENSION / params.viewportWidth,
                  PDF_CANVAS_MAX_DIMENSION / params.viewportHeight,
              )
            : devicePixelRatio
    const scale = Math.min(devicePixelRatio, maxPixelScale, maxDimensionScale)

    return {
        sx: scale,
        sy: scale,
        transform: scale === 1 ? undefined : [scale, 0, 0, scale, 0, 0],
    }
}

export function shouldUpdatePdfContainerWidth(
    currentWidth: number | null,
    nextWidth: number,
): boolean {
    return (
        Number.isFinite(nextWidth) &&
        (currentWidth == null || Math.abs(currentWidth - nextWidth) >= 1)
    )
}

export function isPdfResizeLayoutLocked(element: Element): boolean {
    return element.closest("[data-pdf-resize-locked='true']") != null
}

export function lockPdfDrawingScrollContainer(
    element: HTMLElement,
): PdfDrawingScrollLockSnapshot {
    const lock = {
        element,
        overflowY: element.style.overflowY,
        overscrollBehavior: element.style.overscrollBehavior,
        touchAction: element.style.touchAction,
        hadLockAttribute: element.dataset.pdfDrawingScrollLocked === 'true',
    }

    element.style.overflowY = 'hidden'
    element.style.overscrollBehavior = 'contain'
    element.style.touchAction = 'none'
    element.dataset.pdfDrawingScrollLocked = 'true'

    return lock
}

export function unlockPdfDrawingScrollContainer(
    lock: PdfDrawingScrollLockSnapshot,
): void {
    lock.element.style.overflowY = lock.overflowY
    lock.element.style.overscrollBehavior = lock.overscrollBehavior
    lock.element.style.touchAction = lock.touchAction
    if (!lock.hadLockAttribute) {
        delete lock.element.dataset.pdfDrawingScrollLocked
    }
}

export function markPdfImageSelectionSaved(
    selection: PdfImageSelectionTarget,
    selectorId: string,
): void {
    selection.targetElement.dataset.selectorId = selectorId
    delete selection.targetElement.dataset.pendingSelectionId
    delete selection.targetElement.dataset.saveState
    selection.cleanup?.()
}

export function markPdfImageSelectionSaveFailed(
    selection: PdfImageSelectionTarget,
): void {
    selection.targetElement.dataset.saveState = 'error'
}

export function convertPdfRectToViewportRect(
    rect: PdfRect,
    viewport: PdfViewportLike,
): PdfViewportRect {
    const [firstX, firstY] = viewport.convertToViewportPoint(
        rect.left,
        rect.top,
    )
    const [secondX, secondY] = viewport.convertToViewportPoint(
        rect.right,
        rect.bottom,
    )
    const left = Math.min(firstX, secondX)
    const top = Math.min(firstY, secondY)
    const right = Math.max(firstX, secondX)
    const bottom = Math.max(firstY, secondY)

    return {
        left,
        top,
        width: right - left,
        height: bottom - top,
    }
}

export function convertViewportRectToPdfRect(
    rect: PdfViewportRect,
    viewport: PdfViewportLike,
): PdfRect {
    const [firstX, firstY] = viewport.convertToPdfPoint(rect.left, rect.top)
    const [secondX, secondY] = viewport.convertToPdfPoint(
        rect.left + rect.width,
        rect.top + rect.height,
    )

    return {
        left: Math.min(firstX, secondX),
        right: Math.max(firstX, secondX),
        bottom: Math.min(firstY, secondY),
        top: Math.max(firstY, secondY),
    }
}

function isPointInsideRect(params: {
    point: PdfViewportPoint
    width: number
    height: number
    tolerancePx?: number
}): boolean {
    const tolerancePx = params.tolerancePx ?? 0

    return (
        params.point.x >= -tolerancePx &&
        params.point.y >= -tolerancePx &&
        params.point.x <= params.width + tolerancePx &&
        params.point.y <= params.height + tolerancePx
    )
}

export function getPointerPointInPage(
    event: Pick<PointerEvent, 'clientX' | 'clientY' | 'offsetX' | 'offsetY'>,
    pageElement: HTMLElement,
    pointElement: HTMLElement = pageElement,
): PdfViewportPoint {
    const pageRect = pageElement.getBoundingClientRect()
    const pageWidth = pageElement.offsetWidth || pageRect.width
    const pageHeight = pageElement.offsetHeight || pageRect.height
    const clientPoint = {
        x: event.clientX,
        y: event.clientY,
    }
    if (
        Number.isFinite(clientPoint.x) &&
        Number.isFinite(clientPoint.y) &&
        pageRect.width > 0 &&
        pageRect.height > 0 &&
        pageWidth > 0 &&
        pageHeight > 0 &&
        isPointInsideRect({
            point: {
                x: clientPoint.x - pageRect.left,
                y: clientPoint.y - pageRect.top,
            },
            width: pageRect.width,
            height: pageRect.height,
            tolerancePx: 8,
        })
    ) {
        return {
            x: ((clientPoint.x - pageRect.left) * pageWidth) / pageRect.width,
            y: ((clientPoint.y - pageRect.top) * pageHeight) / pageRect.height,
        }
    }

    const pointElementRect = pointElement.getBoundingClientRect()
    const pointElementWidth = pointElement.offsetWidth || pointElementRect.width
    const pointElementHeight =
        pointElement.offsetHeight || pointElementRect.height
    const offsetPoint = {
        x: event.offsetX,
        y: event.offsetY,
    }
    if (
        Number.isFinite(offsetPoint.x) &&
        Number.isFinite(offsetPoint.y) &&
        pointElementWidth > 0 &&
        pointElementHeight > 0 &&
        pageRect.width > 0 &&
        pageRect.height > 0 &&
        isPointInsideRect({
            point: offsetPoint,
            width: pointElementWidth,
            height: pointElementHeight,
            tolerancePx: 8,
        })
    ) {
        return {
            x:
                offsetPoint.x +
                ((pointElementRect.left - pageRect.left) * pageWidth) /
                    pageRect.width,
            y:
                offsetPoint.y +
                ((pointElementRect.top - pageRect.top) * pageHeight) /
                    pageRect.height,
        }
    }

    return {
        x: event.clientX - pageRect.left,
        y: event.clientY - pageRect.top,
    }
}

function isNodeInsideElement(node: Node | null, element: Element): boolean {
    if (!node) {
        return false
    }
    if (node === element) {
        return true
    }
    return element.contains(node)
}

export function clonePdfTextSelectionRange(
    root: Element = document.body,
    selection: Selection | null = window.getSelection(),
): Range | null {
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
        return null
    }

    const range = selection.getRangeAt(0)
    const commonElement =
        range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
            ? (range.commonAncestorContainer as Element)
            : range.commonAncestorContainer.parentElement
    const textLayer = commonElement?.closest('.textLayer')
    if (
        !textLayer ||
        !root.contains(textLayer) ||
        !isNodeInsideElement(range.startContainer, textLayer) ||
        !isNodeInsideElement(range.endContainer, textLayer)
    ) {
        return null
    }

    return range.cloneRange()
}

function handlePdfKeyDown(
    logic: PdfDocumentRendererLogic,
    event: KeyboardEvent,
): void {
    const { context } = logic.inputs
    const { registryRef, pendingPdfImageSelectionsRef } = logic
    if (
        event.key === 'Escape' &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.shiftKey &&
        !event.altKey &&
        !isEditableKeyboardEventTarget(event)
    ) {
        if (
            dismissPendingEmbedPdfImageSelections({
                pendingSelections: pendingPdfImageSelectionsRef.current,
                events: context.events,
            })
        ) {
            event.preventDefault()
            event.stopPropagation()
        }
        return
    }

    if (
        event.key !== 'Backspace' ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey ||
        isEditableKeyboardEventTarget(event)
    ) {
        return
    }

    const registry = registryRef.current
    const annotation = getEmbedPdfCapability<AnnotationCapability>(
        registry,
        'annotation',
    )
    const documentManager = getEmbedPdfCapability<DocumentManagerCapability>(
        registry,
        'document-manager',
    )
    const documentId =
        annotation && documentManager
            ? getEmbedPdfActiveDocumentId({ documentManager })
            : null
    if (!annotation || !documentId) {
        return
    }

    const annotationScope = annotation.forDocument(documentId)
    if (
        !hasSelectedEmbedPdfAnnotations({
            annotation: annotationScope,
        })
    ) {
        return
    }

    event.preventDefault()
    event.stopPropagation()
    if (
        !executeEmbedPdfNativeAnnotationDelete({
            registry,
            documentId,
        })
    ) {
        context.events.emitDetached({
            type: 'showError',
            errorCategory: 'red',
            message: 'Failed to delete PDF highlight',
        })
    }
}

/**
 * Opens a chat citation (a text chunk): finds its passage in the PDF, shows
 * it as a highlight in the citation's colour and scrolls to it. A chunk has
 * no position in the PDF, only its text and pages.
 */
async function scrollEmbedPdfToTextChunk(params: {
    logic: PdfDocumentRendererLogic
    selector: TextChunkSelectorEntity
    documentId: string
    annotation: AnnotationCapability
    scroll: ScrollCapability
    documentManager: DocumentManagerCapability | null
}): Promise<void> {
    const { context } = params.logic.inputs
    const engine = params.logic.registryRef.current?.getEngine()
    const pdfDocument = params.documentManager?.getDocument(params.documentId)
    if (!engine || !pdfDocument) {
        return
    }
    const pages = params.selector as {
        pageStart?: unknown
        pageEnd?: unknown
    }
    try {
        const regions = await locateTextChunkInPdf({
            engine,
            document: pdfDocument,
            quote: params.selector.quote,
            pageStart:
                typeof pages.pageStart === 'number'
                    ? pages.pageStart
                    : undefined,
            pageEnd:
                typeof pages.pageEnd === 'number' ? pages.pageEnd : undefined,
        })
        if (!regions) {
            context.events.emitDetached({
                type: 'showError',
                errorCategory: 'yellow',
                message: 'Could not find this passage in the PDF',
            })
            return
        }
        const passage: TextSelectorEntity = {
            ...params.selector,
            selector_type: 'text_selector',
            position: {
                selectors: [
                    { type: 'TextQuoteSelector', exact: params.selector.quote },
                    { type: 'TextRegionSelector', regions },
                ],
            },
        } as TextSelectorEntity
        pushEmbedPdfHighlightAnnotations({
            annotation: params.annotation,
            documentId: params.documentId,
            annotations: buildEmbedPdfHighlightAnnotationsFromMemexSelector({
                selector: passage,
                colorValue: getHighlightColorValue({
                    color: params.selector.color,
                    context,
                }),
            }),
            isAnnotationReady:
                params.logic.annotationLoadedDocumentIdsRef.current.has(
                    params.documentId,
                ),
            selectorId: params.selector.id,
        })
        scrollEmbedPdfToSelector({
            selector: passage,
            annotation: params.annotation.forDocument(params.documentId),
            scroll: params.scroll.forDocument(params.documentId),
        })
    } catch (error) {
        context.bgModules.errorHandling.events.emitDetached({
            type: 'captureError',
            error,
            options: {
                context: 'pdf-viewer:scroll-to-text-chunk',
                errorClass: 'yellow',
            },
        })
        context.events.emitDetached({
            type: 'showError',
            errorCategory: 'red',
            message: 'Could not open this passage in the PDF',
        })
    }
}

async function anchorAndScrollEmbedPdfToSelector(
    logic: PdfDocumentRendererLogic,
    contentId: string,
): Promise<void> {
    const { context } = logic.inputs
    const { registryRef, annotationLoadedDocumentIdsRef } = logic
    const annotation = getEmbedPdfCapability<AnnotationCapability>(
        registryRef.current,
        'annotation',
    )
    const scroll = getEmbedPdfCapability<ScrollCapability>(
        registryRef.current,
        'scroll',
    )
    const documentManager = getEmbedPdfCapability<DocumentManagerCapability>(
        registryRef.current,
        'document-manager',
    )
    const documentId = getEmbedPdfActiveDocumentId({
        documentManager,
    })
    if (!annotation || !scroll || !documentId) {
        return
    }

    const selector = context.globalLogic.state.contentEntities[contentId]
    if (selector?.type !== 'selector') {
        return
    }

    if (selector.selector_type === 'text_chunk') {
        await scrollEmbedPdfToTextChunk({
            logic,
            selector,
            documentId,
            annotation,
            scroll,
            documentManager,
        })
        return
    }

    const annotationScope = annotation.forDocument(documentId)
    if (
        !findEmbedPdfAnnotationForSelector({
            annotation: annotationScope,
            selectorId: selector.id,
        })
    ) {
        await renderEmbedPdfSelector({
            registry: registryRef.current,
            selector,
            colorValue: getHighlightColorValue({
                color: 'color' in selector ? selector.color : undefined,
                context,
            }),
            isAnnotationReady: (activeDocumentId) =>
                annotationLoadedDocumentIdsRef.current.has(activeDocumentId),
        })
    }

    scrollEmbedPdfToSelector({
        selector,
        annotation: annotationScope,
        scroll: scroll.forDocument(documentId),
    })
}

function handlePdfViewerEvent(
    logic: PdfDocumentRendererLogic,
    event: PdfViewerEvent,
): void {
    const { context, resolvedDocument } = logic.inputs
    const {
        registryRef,
        pendingEmbedPdfSelectorDeletesRef,
        pendingPdfImageSelectionsRef,
        pendingEmbedPdfTextMarkupRecolorsRef,
    } = logic
    if (event.type === 'removeHighlight') {
        const annotation = getEmbedPdfCapability<AnnotationCapability>(
            registryRef.current,
            'annotation',
        )
        const documentManager =
            getEmbedPdfCapability<DocumentManagerCapability>(
                registryRef.current,
                'document-manager',
            )
        const documentId = getEmbedPdfActiveDocumentId({
            documentManager,
        })
        if (!annotation || !documentId) {
            return
        }

        pendingEmbedPdfSelectorDeletesRef.current.add(event.contentId)
        deleteEmbedPdfSelectorAnnotations({
            annotation: annotation.forDocument(documentId),
            selectorId: event.contentId,
        })
        queueMicrotask(() => {
            pendingEmbedPdfSelectorDeletesRef.current.delete(event.contentId)
        })
        return
    }

    if (event.type === 'pdfImageSelectionCreateRequested') {
        const pendingSelection = pendingPdfImageSelectionsRef.current.get(
            event.selectionId,
        )
        if (!pendingSelection) {
            return
        }

        pendingPdfImageSelectionsRef.current.delete(event.selectionId)
        void (async () => {
            const render = getEmbedPdfCapability<RenderCapability>(
                registryRef.current,
                'render',
            )
            const selector = await saveEmbedPdfPaintedAnnotationSelector({
                annotation:
                    event.color != null
                        ? applyEmbedPdfAnnotationAppearancePatch(
                              pendingSelection.annotation,
                              {
                                  color: getHighlightColorValue({
                                      color: event.color,
                                      context,
                                  }),
                              },
                          )
                        : pendingSelection.annotation,
                render,
                documentId: pendingSelection.documentId,
                context,
                resolvedDocument,
            })
            if (!selector) {
                return
            }

            await openPdfImageSelectorReference({
                selector,
                event,
                context,
            })
            context.events.emitDetached({
                type: 'highlightClicked',
                contentId: selector.id,
            })
        })().catch((error) => {
            context.services.logger.error(
                'Failed to create PDF image selector',
                { error },
            )
            reportPdfViewerError({
                context,
                error,
                operation: 'pdf-viewer:save-image-selector',
                message: 'Failed to save PDF highlight',
            })
        })
        return
    }

    if (event.type === 'pdfImageSelectionColorChanged') {
        const pendingSelection = pendingPdfImageSelectionsRef.current.get(
            event.selectionId,
        )
        if (!pendingSelection) {
            return
        }

        const annotation = getEmbedPdfCapability<AnnotationCapability>(
            registryRef.current,
            'annotation',
        )
        const updatedAnnotation = applyEmbedPdfAnnotationAppearancePatch(
            pendingSelection.annotation,
            { color: event.colorValue },
        )
        pendingPdfImageSelectionsRef.current.set(event.selectionId, {
            ...pendingSelection,
            annotation: updatedAnnotation,
        })
        annotation?.forDocument(pendingSelection.documentId).updateAnnotations([
            {
                pageIndex: pendingSelection.annotation.pageIndex,
                id: pendingSelection.annotation.id,
                patch: buildEmbedPdfAnnotationColorPatch(
                    pendingSelection.annotation,
                    event.colorValue,
                ),
            },
        ])
        return
    }

    if (event.type === 'pdfImageSelectionDismissed') {
        const pendingSelection = pendingPdfImageSelectionsRef.current.get(
            event.selectionId,
        )
        if (!pendingSelection) {
            return
        }
        pendingPdfImageSelectionsRef.current.delete(event.selectionId)
        const annotation = getEmbedPdfCapability<AnnotationCapability>(
            registryRef.current,
            'annotation',
        )
        annotation
            ?.forDocument(pendingSelection.documentId)
            .deleteAnnotation(
                pendingSelection.annotation.pageIndex,
                pendingSelection.annotation.id,
            )
        return
    }

    if (event.type === 'pdfSelectorColorChanged') {
        const annotation = getEmbedPdfCapability<AnnotationCapability>(
            registryRef.current,
            'annotation',
        )
        const documentManager =
            getEmbedPdfCapability<DocumentManagerCapability>(
                registryRef.current,
                'document-manager',
            )
        const documentId = getEmbedPdfActiveDocumentId({
            documentManager,
        })
        if (!annotation || !documentId) {
            return
        }
        const selector =
            context.globalLogic.state.contentEntities[event.selectorId] ??
            context.globalLogic.state.contentEntities[event.selectorId]
        const annotationScope = annotation.forDocument(documentId)
        const mergedContentEntities = {
            ...context.globalLogic.state.contentEntities,
            ...context.globalLogic.state.contentEntities,
        }
        if (
            updateSelectedEmbedPdfSelectorAnnotationsColor({
                annotation: annotationScope,
                contentEntities: mergedContentEntities,
                selectorId: event.selectorId,
                color: event.colorValue,
            })
        ) {
            return
        }
        if (
            selector?.type === 'selector' &&
            selector.selector_type === 'text_selector'
        ) {
            const existingAnnotationIds = annotationScope
                .getAnnotations()
                .filter(
                    (trackedAnnotation) =>
                        getPdfAnnotationSelectorId(trackedAnnotation.object) ===
                        selector.id,
                )
                .map((trackedAnnotation) => trackedAnnotation.object.id)

            if (existingAnnotationIds.length === 0) {
                context.events.emitDetached({
                    type: 'rerenderHighlights',
                })
                return
            }

            pendingEmbedPdfTextMarkupRecolorsRef.current.set(selector.id, {
                selectorId: selector.id,
                annotationIds: new Set(existingAnnotationIds),
            })

            if (
                !deleteEmbedPdfSelectorAnnotations({
                    annotation: annotationScope,
                    selectorId: selector.id,
                })
            ) {
                pendingEmbedPdfTextMarkupRecolorsRef.current.delete(selector.id)
            }
            return
        }

        updateEmbedPdfSelectorAnnotationsColor({
            annotation: annotationScope,
            selectorId: event.selectorId,
            color: event.colorValue,
        })
        return
    }
}

function publishEmbedPdfToolbarControls(
    rendererLogic: PdfDocumentRendererLogic,
): void {
    const { context, onPdfToolbarControlsChanged } = rendererLogic.inputs
    const {
        registryRef,
        nativeAnnotationSavePromisesRef,
        pendingAnnotationAppearancePatchesRef,
    } = rendererLogic
    const documentManager = getEmbedPdfCapability<DocumentManagerCapability>(
        registryRef.current,
        'document-manager',
    )
    const documentId = getEmbedPdfActiveDocumentId({ documentManager })
    onPdfToolbarControlsChanged?.(
        documentId
            ? createPdfToolbarControls({
                  registry: registryRef.current,
                  documentId,
                  context,
                  nativeAnnotationSavePromisesRef,
                  pendingAnnotationAppearancePatchesRef,
              })
            : null,
    )
}

/** How long the reader waits for the first page image once the pages are laid out. */
const PDF_FIRST_PAGE_RENDER_WAIT_MS = 2_000

function handleEmbedPdfReady(
    rendererLogic: PdfDocumentRendererLogic,
    registry: PluginRegistry,
): void {
    const {
        context,
        resolvedDocument,
        onDocumentRendered,
        onPdfAnnotationStyleMenuRequested,
        pdfZoomPercent,
        pdfAnnotationEditorMode,
        pdfAnnotationColor,
        pdfConfirmTextMarkupAnnotations,
        pdfPageControlsBottomInset,
    } = rendererLogic.inputs
    const {
        containerRef,
        registryRef,
        pdfNavigationLockedRef,
        embedPdfTextSelectionCleanupRef,
        embedPdfDocumentCleanupRef,
        embedPdfAnnotationIntegrationRef,
        annotationLoadedDocumentIdsRef,
        nativeAnnotationSaveIdsRef,
        nativeAnnotationSavePromisesRef,
        pendingAnnotationAppearancePatchesRef,
        previousPdfSelectionKeyRef,
        activePdfTextSelectionRef,
        latestPdfTextSelectionRef,
        pendingPdfImageSelectionsRef,
        pendingEmbedPdfTextMarkupRecolorsRef,
        pendingEmbedPdfSelectorDeletesRef,
        pendingNativePdfTextSelectionActionRef,
        focusedPdfSelectorIdsRef,
        shiftKeyDownRef,
        pdfAnnotationColorIdRef,
        pdfAnnotationColorRef,
    } = rendererLogic
    const publishPdfToolbarControls = () =>
        publishEmbedPdfToolbarControls(rendererLogic)
    const showEmbedPdfNativeMenuBar = shouldShowEmbedPdfNativeMenuBar()
    rendererLogic.rememberEmbedPdfRegistry(registry)
    embedPdfTextSelectionCleanupRef.current?.()
    embedPdfDocumentCleanupRef.current?.()
    if (embedPdfAnnotationIntegrationRef.current) {
        unregisterViewerAnnotationIntegration(
            embedPdfAnnotationIntegrationRef.current,
        )
    }
    annotationLoadedDocumentIdsRef.current.clear()
    const embedPdfAnnotationIntegration =
        createEmbedPdfViewerAnnotationIntegration({
            getRegistry: () => registryRef.current,
            isAnnotationReady: (documentId) =>
                annotationLoadedDocumentIdsRef.current.has(documentId),
        })
    rendererLogic.setEmbedPdfAnnotationIntegration(
        embedPdfAnnotationIntegration,
    )
    registerViewerAnnotationIntegration(embedPdfAnnotationIntegration)
    const embedPdfDocumentPagePart = createPdfDocumentPagePart({
        getEngine: () => registryRef.current?.getEngine() ?? null,
        getActiveDocument: () => {
            const activeDocumentManager =
                getEmbedPdfCapability<DocumentManagerCapability>(
                    registryRef.current,
                    'document-manager',
                )
            const activeDocumentId = getEmbedPdfActiveDocumentId({
                documentManager: activeDocumentManager,
            })
            return activeDocumentId
                ? (activeDocumentManager?.getDocument(activeDocumentId) ?? null)
                : null
        },
        anchorAndScrollToSelector: (contentId) =>
            anchorAndScrollEmbedPdfToSelector(rendererLogic, contentId),
    })
    rendererLogic.setEmbedPdfDocumentPagePart(embedPdfDocumentPagePart)
    removeEmbedPdfUiCommands(registry, PDF_HIDDEN_ANNOTATION_UI_COMMAND_IDS)
    configureEmbedPdfNativeSelectionMenus({
        confirmAction: rendererLogic.plugins.confirmation.request,
        registry,
        containerRef,
        context,
        resolvedDocument,
        activeSelectionRef: activePdfTextSelectionRef,
        latestSelectionRef: latestPdfTextSelectionRef,
        pendingNativePdfTextSelectionActionRef,
        nativeAnnotationSavePromisesRef,
        pendingAnnotationAppearancePatchesRef,
        pendingPdfImageSelectionsRef,
        onPdfAnnotationStyleMenuRequested,
        pdfAnnotationColorIdRef,
        pdfAnnotationColorRef,
        getShiftKeyDown: () => shiftKeyDownRef.current,
    })
    rendererLogic.setEmbedPdfTextSelectionCleanup(
        trackEmbedPdfTextSelection({
            registry,
            activeSelectionRef: activePdfTextSelectionRef,
            onSelectionDataChanged: (selection) => {
                rendererLogic.setLatestPdfTextSelection(selection)
            },
        }),
    )
    const documentManager = getEmbedPdfCapability<DocumentManagerCapability>(
        registry,
        'document-manager',
    )
    const annotation = getEmbedPdfCapability<AnnotationCapability>(
        registry,
        'annotation',
    )
    const render = getEmbedPdfCapability<RenderCapability>(registry, 'render')
    const selection = getEmbedPdfCapability<SelectionCapability>(
        registry,
        'selection',
    )
    const scroll = getEmbedPdfCapability<ScrollCapability>(registry, 'scroll')
    const viewport = getEmbedPdfCapability<ViewportCapability>(
        registry,
        'viewport',
    )
    const zoom = getEmbedPdfCapability<ZoomCapability>(registry, 'zoom')
    const search = getEmbedPdfCapability<SearchCapability>(registry, 'search')
    const spread = getEmbedPdfCapability<SpreadCapability>(registry, 'spread')
    const ui = getEmbedPdfCapability<UICapability>(registry, 'ui')
    const history = getEmbedPdfCapability<HistoryCapability>(
        registry,
        'history',
    )
    if (!showEmbedPdfNativeMenuBar) {
        hideEmbedPdfNativeMenuBar(registry)
    }
    if (pdfPageControlsBottomInset) {
        liftEmbedPdfPageControls(registry, pdfPageControlsBottomInset)
    }
    const openDocuments = documentManager?.getOpenDocuments() ?? []
    for (const documentState of openDocuments) {
        if (documentState.status === 'loaded') {
            annotationLoadedDocumentIdsRef.current.add(documentState.id)
        }
    }
    const cleanups: Array<() => void> = []
    const container = containerRef.current
    const embedPdfViewportElement = container
        ? getEmbedPdfViewportElement(container)
        : null
    if (
        container &&
        embedPdfViewportElement &&
        annotation &&
        selection &&
        scroll &&
        viewport
    ) {
        cleanups.push(
            setupEmbedPdfLinkClickNavigation({
                element: embedPdfViewportElement,
                container,
                annotation,
                selection,
                scroll,
                viewport,
                getDocumentId: () =>
                    getEmbedPdfActiveDocumentId({
                        documentManager,
                    }),
            }),
        )
    }
    if (embedPdfViewportElement && zoom) {
        cleanups.push(
            setupEmbedPdfPinchZoomGestures({
                element: embedPdfViewportElement,
                zoom,
                viewport,
                getIsNavigationLocked: () => pdfNavigationLockedRef.current,
                getDocumentId: () =>
                    getEmbedPdfActiveDocumentId({
                        documentManager,
                    }),
            }),
        )
    }
    const documentOpenedCleanup = documentManager?.onDocumentOpened(
        (documentState) => {
            if (!showEmbedPdfNativeMenuBar) {
                closeEmbedPdfNativeMenuBarForDocument({
                    documentId: documentState.id,
                    ui,
                })
            }
            if (documentState.status === 'loaded') {
                annotationLoadedDocumentIdsRef.current.add(documentState.id)
            } else {
                annotationLoadedDocumentIdsRef.current.delete(documentState.id)
            }
            context.events.emitDetached({
                type: 'rerenderHighlights',
            })
            publishPdfToolbarControls()
        },
    )
    if (documentOpenedCleanup) {
        cleanups.push(documentOpenedCleanup)
    }
    const annotationToolCleanup = annotation?.onActiveToolChange(() => {
        publishPdfToolbarControls()
    })
    if (annotationToolCleanup) {
        cleanups.push(annotationToolCleanup)
    }
    const annotationStateCleanup = annotation?.onStateChange((event) => {
        publishPdfToolbarControls()

        const activeDocumentId = getEmbedPdfActiveDocumentId({
            documentManager,
        })
        if (activeDocumentId !== event.documentId) {
            return
        }

        const selectionKey = `${event.documentId}:${event.state.selectedUids.join(',')}`
        if (previousPdfSelectionKeyRef.current === selectionKey) {
            return
        }
        rendererLogic.setPreviousPdfSelectionKey(selectionKey)

        const annotationScope = annotation.forDocument(event.documentId)
        dismissPendingEmbedPdfImageSelectionsAfterNativeDeselection({
            pendingSelections: pendingPdfImageSelectionsRef.current,
            selectedUids: event.state.selectedUids,
            annotation,
            documentId: event.documentId,
            events: context.events,
        })
        const mergedContentEntities = {
            ...context.globalLogic.state.contentEntities,
            ...context.globalLogic.state.contentEntities,
        }
        const nextFocusedSelectorIds = new Set(
            getSelectedMemexPdfSelectorIds({
                annotation: annotationScope,
                contentEntities: mergedContentEntities,
            }),
        )
        syncFocusedEmbedPdfSelectorColors({
            annotation: annotationScope,
            previousFocusedSelectorIds: focusedPdfSelectorIdsRef.current,
            nextFocusedSelectorIds,
            contentEntities: mergedContentEntities,
            context,
            colorUtils: context.uiCapabilities.annotations.colorUtils,
        })
        rendererLogic.setFocusedPdfSelectorIds(nextFocusedSelectorIds)
        if (event.state.selectedUids.length === 0) {
            rendererLogic.setPreviousPdfSelectionKey(null)
        }
    })
    if (annotationStateCleanup) {
        cleanups.push(annotationStateCleanup)
    }
    const zoomStateCleanup = zoom?.onStateChange(() => {
        publishPdfToolbarControls()
    })
    if (zoomStateCleanup) {
        cleanups.push(zoomStateCleanup)
    }
    const searchStateCleanup = search?.onStateChange(() => {
        publishPdfToolbarControls()
    })
    if (searchStateCleanup) {
        cleanups.push(searchStateCleanup)
    }
    const spreadCleanup = spread?.onSpreadChange(() => {
        publishPdfToolbarControls()
    })
    if (spreadCleanup) {
        cleanups.push(spreadCleanup)
    }
    const scrollStateCleanup = scroll?.onStateChange(() => {
        publishPdfToolbarControls()
    })
    if (scrollStateCleanup) {
        cleanups.push(scrollStateCleanup)
    }
    const historyStateCleanup = history?.onHistoryChange(() => {
        publishPdfToolbarControls()
    })
    if (historyStateCleanup) {
        cleanups.push(historyStateCleanup)
    }
    const toolbarDocumentId = getEmbedPdfActiveDocumentId({
        documentManager,
    })
    const sidebarCleanup = toolbarDocumentId
        ? ui?.forDocument(toolbarDocumentId).onSidebarChanged(() => {
              publishPdfToolbarControls()
          })
        : undefined
    if (sidebarCleanup) {
        cleanups.push(sidebarCleanup)
    }
    const finalizedNativeSelectionActions =
        new WeakSet<PendingEmbedPdfNativeTextSelectionAction>()
    const annotationLoadedCleanup = annotation?.onAnnotationEvent((event) => {
        if (event.type !== 'loaded') {
            if (event.type === 'delete') {
                const contentEntities = {
                    ...context.globalLogic.state.contentEntities,
                    ...context.globalLogic.state.contentEntities,
                }
                const deletedTarget = getMemexPdfSelectorTarget({
                    annotation: event.annotation,
                    contentEntities,
                })
                if (!deletedTarget) {
                    return
                }
                const { selectorId } = deletedTarget

                const pendingRecolor =
                    pendingEmbedPdfTextMarkupRecolorsRef.current.get(selectorId)
                if (pendingRecolor) {
                    pendingRecolor.annotationIds.delete(event.annotation.id)
                    if (pendingRecolor.annotationIds.size === 0) {
                        pendingEmbedPdfTextMarkupRecolorsRef.current.delete(
                            selectorId,
                        )
                        context.events.emitDetached({
                            type: 'rerenderHighlights',
                        })
                    }
                    return
                }

                if (pendingEmbedPdfSelectorDeletesRef.current.has(selectorId)) {
                    return
                }
                // A chat citation's highlight is only shown, never stored:
                // removing it leaves the cited chunk alone.
                const deletedSelector = contentEntities[selectorId]
                if (
                    deletedSelector?.type === 'selector' &&
                    deletedSelector.selector_type === 'text_chunk'
                ) {
                    return
                }

                const removedReferences = Object.fromEntries(
                    Object.entries(
                        context.globalLogic.state.referencesByContentEntityId,
                    ).flatMap(([contentId, references]) => {
                        const contentEntityIds = filterContentEntityReferences(
                            references.contentEntityIds,
                            (reference) => reference.id === selectorId,
                        )
                        return contentEntityIds.length
                            ? [
                                  [
                                      contentId,
                                      {
                                          contentEntityIds,
                                          tagIds: [] as string[],
                                      },
                                  ] as const,
                              ]
                            : []
                    }),
                )
                pendingEmbedPdfSelectorDeletesRef.current.add(selectorId)
                removePdfSelectorFromViewerState({
                    context,
                    selectorId,
                })
                context.events.emitDetached({
                    type: 'rerenderHighlights',
                })
                void context.bgModules.pageInteractions
                    .deleteSelector({
                        selectorContentId: selectorId,
                    })
                    .catch((error) => {
                        context.services.logger.error(
                            'Failed to delete PDF selector',
                            { error },
                        )
                        if (
                            deletedSelector &&
                            !context.globalLogic.state.contentEntities[
                                selectorId
                            ]
                        ) {
                            context.globalLogic.addContentEntitiesToCache([
                                deletedSelector,
                            ])
                        }
                        context.globalLogic.mergeReferencesByContentEntityId(
                            removedReferences,
                        )
                        context.events.emitDetached({
                            type: 'rerenderHighlights',
                        })
                        reportPdfViewerError({
                            context,
                            error,
                            operation: 'pdf-viewer:delete-selector',
                            message: 'Failed to delete PDF highlight',
                        })
                    })
                    .finally(() => {
                        pendingEmbedPdfSelectorDeletesRef.current.delete(
                            selectorId,
                        )
                    })
                return
            }
            if (!shouldPersistEmbedPdfAnnotationEvent(event)) {
                return
            }
            const saveKey = `${event.documentId}:${event.annotation.id}`
            const existingEntity =
                context.globalLogic.state.contentEntities?.[event.annotation.id]
            if (
                shouldConfirmEmbedPdfAnnotationBeforePersistence({
                    annotation: event.annotation,
                    documentId: event.documentId,
                    confirmTextMarkupAnnotations:
                        pdfConfirmTextMarkupAnnotations,
                    pendingNativeTextSelectionAction:
                        pendingNativePdfTextSelectionActionRef.current,
                    existingEntity,
                })
            ) {
                updatePendingEmbedPdfImageSelection({
                    pendingSelections: pendingPdfImageSelectionsRef.current,
                    annotation: event.annotation,
                    documentId: event.documentId,
                    annotationScope: annotation.forDocument(event.documentId),
                    rect:
                        containerRef.current && scroll && viewport
                            ? getEmbedPdfAnnotationClientRect({
                                  container: containerRef.current,
                                  documentId: event.documentId,
                                  annotation: event.annotation,
                                  scroll,
                                  viewport,
                              })
                            : null,
                    container: containerRef.current,
                    scroll,
                    viewport,
                    context,
                })
                return
            }
            if (nativeAnnotationSaveIdsRef.current.has(saveKey)) {
                return
            }
            nativeAnnotationSaveIdsRef.current.add(saveKey)
            const currentAction = pendingNativePdfTextSelectionActionRef.current
            const pendingAction =
                event.type === 'create' &&
                isTextMarkupAnnotation(event.annotation) &&
                currentAction?.documentId === event.documentId
                    ? currentAction
                    : null
            const cachedSelection = latestPdfTextSelectionRef.current
            const savePromise = (async () => {
                const shouldCreateOptimisticReferenceAnnotation =
                    event.type === 'create' &&
                    isTextMarkupAnnotation(event.annotation) &&
                    pendingAction == null
                let didCreateOptimisticReferenceAnnotation = false
                const annotationText =
                    getPdfAnnotationText(event.annotation) ||
                    getEmbedPdfAnnotationTextFromSelectionData({
                        annotation: event.annotation,
                        documentId: event.documentId,
                        cachedSelection,
                    }) ||
                    (await getEmbedPdfAnnotationTextFromActiveSelection({
                        annotation: event.annotation,
                        documentId: event.documentId,
                        selection,
                    })) ||
                    getEmbedPdfAnnotationTextFromDom({
                        annotation: event.annotation,
                        container: containerRef.current,
                        documentId: event.documentId,
                        scroll,
                        viewport,
                    })
                const selector = await saveEmbedPdfPaintedAnnotationSelector({
                    annotation: event.annotation,
                    render,
                    documentId: event.documentId,
                    context,
                    resolvedDocument,
                    text: annotationText || undefined,
                    getAppearancePatch: () =>
                        pendingAnnotationAppearancePatchesRef.current.get(
                            saveKey,
                        ),
                    skipPersistence: shouldCreateOptimisticReferenceAnnotation,
                    onOptimisticSelector:
                        shouldCreateOptimisticReferenceAnnotation
                            ? async ({ selector, imageEntity }) => {
                                  didCreateOptimisticReferenceAnnotation = true
                                  cacheEmbedPdfSelectorReference({
                                      selector,
                                      imageEntity,
                                      context,
                                  })
                                  await savePdfSelectorReferenceAnnotation({
                                      selector,
                                      context,
                                  })
                              }
                            : undefined,
                })

                return {
                    selector,
                    didCreateOptimisticReferenceAnnotation,
                }
            })()
            const selectorSavePromise = savePromise.then(
                ({ selector }) => selector,
            )
            nativeAnnotationSavePromisesRef.current.set(
                saveKey,
                selectorSavePromise,
            )
            void selectorSavePromise.catch(() => undefined)
            void savePromise
                .then(async (result) => {
                    let action: PendingEmbedPdfNativeTextSelectionAction | null =
                        null
                    if (
                        result.selector &&
                        pendingAction &&
                        !finalizedNativeSelectionActions.has(pendingAction)
                    ) {
                        finalizedNativeSelectionActions.add(pendingAction)
                        action = pendingAction
                    }
                    const followUp =
                        await finalizeSavedEmbedPdfAnnotationSelector({
                            selector: result.selector,
                            annotation: event.annotation,
                            annotationCapability: annotation,
                            documentId: event.documentId,
                            pendingAction: action,
                            cachedSelection,
                            context,
                            nativeEventType: event.type,
                            skipReferenceAnnotationSave:
                                result.didCreateOptimisticReferenceAnnotation,
                        })
                    if (
                        followUp.shouldClearPendingAction &&
                        pendingNativePdfTextSelectionActionRef.current ===
                            action
                    ) {
                        rendererLogic.clearPendingNativePdfTextSelectionAction()
                    }
                })
                .catch((error) => {
                    if (
                        pendingNativePdfTextSelectionActionRef.current ===
                        pendingAction
                    ) {
                        rendererLogic.clearPendingNativePdfTextSelectionAction()
                    }
                    context.services.logger.error(
                        'Failed to save PDF annotation selector',
                        { error },
                    )
                    reportPdfViewerError({
                        context,
                        error,
                        operation: 'pdf-viewer:save-annotation-selector',
                        message: 'Failed to save PDF annotation',
                    })
                })
                .finally(() => {
                    nativeAnnotationSaveIdsRef.current.delete(saveKey)
                    nativeAnnotationSavePromisesRef.current.delete(saveKey)
                    pendingAnnotationAppearancePatchesRef.current.delete(
                        saveKey,
                    )
                })
            return
        }
        annotationLoadedDocumentIdsRef.current.add(event.documentId)
        context.events.emitDetached({
            type: 'rerenderHighlights',
        })
    })
    if (annotationLoadedCleanup) {
        cleanups.push(annotationLoadedCleanup)
    }
    // The reader shows its loading state until the first page image is
    // rendered (a tile is ready), or until EmbedPDF shows its error for a
    // document that fails to open. EmbedPDF reports no failed page render, so
    // once the pages are laid out the viewer shows after a bounded wait even
    // without a rendered tile. The emitters replay their last event, so a page
    // rendered before this callback still reports.
    let hasReportedDocumentRendered = false
    const reportDocumentRendered = () => {
        if (hasReportedDocumentRendered) {
            return
        }
        hasReportedDocumentRendered = true
        rendererLogic.scheduleDocumentRendered(onDocumentRendered)
    }
    const tiling = getEmbedPdfCapability<TilingCapability>(registry, 'tiling')
    const tileRenderingCleanup = tiling?.onTileRendering((event) => {
        const hasRenderedTile = Object.values(event.tiles).some((tiles) =>
            tiles.some((tile) => tile.status === 'ready'),
        )
        if (hasRenderedTile) {
            reportDocumentRendered()
        }
    })
    if (tileRenderingCleanup) {
        cleanups.push(tileRenderingCleanup)
    }
    let firstPageRenderWaitTimeout: number | null = null
    const layoutReadyCleanup = scroll?.onLayoutReady((event) => {
        if (!event.isInitial || hasReportedDocumentRendered) {
            return
        }
        if (!tiling) {
            reportDocumentRendered()
            return
        }
        firstPageRenderWaitTimeout ??= window.setTimeout(
            reportDocumentRendered,
            PDF_FIRST_PAGE_RENDER_WAIT_MS,
        )
    })
    if (layoutReadyCleanup) {
        cleanups.push(layoutReadyCleanup)
    }
    cleanups.push(() => {
        if (firstPageRenderWaitTimeout != null) {
            window.clearTimeout(firstPageRenderWaitTimeout)
        }
    })
    const documentErrorCleanup = documentManager?.onDocumentError(
        reportDocumentRendered,
    )
    if (documentErrorCleanup) {
        cleanups.push(documentErrorCleanup)
    }
    // The host hides what floats over the viewer while EmbedPDF shows a dialog.
    const modalChangedCleanup = ui?.onModalChanged(({ isOpen }) => {
        rendererLogic.inputs.onPdfDialogOpenChange?.(isOpen)
    })
    if (modalChangedCleanup) {
        cleanups.push(modalChangedCleanup)
    }
    rendererLogic.setEmbedPdfDocumentCleanup(
        cleanups.length > 0
            ? () => {
                  for (const cleanup of cleanups) {
                      cleanup()
                  }
              }
            : null,
    )
    context.events.emitDetached({
        type: 'rerenderHighlights',
    })
    applyEmbedPdfZoomPercent(registry, pdfZoomPercent)
    applyEmbedPdfAnnotationEditorState({
        registry,
        mode: pdfAnnotationEditorMode,
        color: pdfAnnotationColor,
    })
    publishPdfToolbarControls()
    if (!scroll) {
        reportDocumentRendered()
    }
}

const PDF_RENDERER_VIEWER_ACTIONS: PdfRendererViewerActions = {
    handleReady: handleEmbedPdfReady,
    handleKeyDown: handlePdfKeyDown,
    handleViewerEvent: handlePdfViewerEvent,
}

export const PdfDocumentRenderer: FC<PdfDocumentRendererProps> = ({
    context,
    resolvedDocument,
    onDocumentRendered,
    onPdfToolbarControlsChanged,
    onPdfAnnotationStyleMenuRequested,
    pdfDesktopToolbar,
    pdfZoomPercent,
    pdfAnnotationEditorMode,
    pdfAnnotationColorId,
    pdfAnnotationColor,
    pdfConfirmTextMarkupAnnotations,
    pdfNavigationLocked,
    pdfPageControlsBottomInset,
    pdfViewportTopInset,
    onPdfDialogOpenChange,
}) => {
    const { logic: rendererLogic, state: rendererState } = useLogic({
        LogicClass: PdfDocumentRendererLogic,
        deps: { viewerActions: PDF_RENDERER_VIEWER_ACTIONS },
        inputs: {
            context,
            resolvedDocument,
            onPdfToolbarControlsChanged,
            onDocumentRendered,
            onPdfAnnotationStyleMenuRequested,
            pdfZoomPercent,
            pdfAnnotationEditorMode,
            pdfConfirmTextMarkupAnnotations,
            document: resolvedDocument.document,
            browserFile: context.services.browserFile,
            pdfAnnotationColorId,
            pdfAnnotationColor,
            pdfNavigationLocked,
            pdfPageControlsBottomInset,
            pdfViewportTopInset,
            onPdfDialogOpenChange,
        },
    })

    const { containerRef, registryRef } = rendererLogic

    // Effect: EmbedPDF viewer (third-party widget) zoom, kept at the toolbar's zoom percent.
    useEffect(() => {
        applyEmbedPdfZoomPercent(registryRef.current, pdfZoomPercent)
    }, [registryRef, pdfZoomPercent])
    // Effect: scroll lock on the EmbedPDF viewport DOM node while a drawing tool locks navigation.
    useEffect(() => {
        const container = containerRef.current
        if (!container || pdfNavigationLocked !== true) {
            return
        }

        const lock = lockPdfDrawingScrollContainer(
            getEmbedPdfViewportElement(container),
        )
        return () => unlockPdfDrawingScrollContainer(lock)
    }, [containerRef, pdfNavigationLocked])
    // Effect: EmbedPDF viewer (third-party widget) annotation color defaults, kept at the toolbar's choice without clearing the active tool.
    useEffect(() => {
        applyEmbedPdfAnnotationColorDefaults(
            registryRef.current,
            pdfAnnotationColor,
        )
    }, [registryRef, pdfAnnotationColor])
    // Effect: EmbedPDF viewer (third-party widget) legacy annotation editor mode, kept at the toolbar's choice.
    useEffect(() => {
        const annotation = getEmbedPdfCapability<AnnotationCapability>(
            registryRef.current,
            'annotation',
        )
        annotation?.setActiveTool(
            getEmbedPdfAnnotationToolId(pdfAnnotationEditorMode),
        )
    }, [registryRef, pdfAnnotationEditorMode])

    const config: PDFViewerConfig | null = rendererState.pdfObjectUrl
        ? createEmbedPdfViewerConfig(rendererState.pdfObjectUrl)
        : null

    if (!config) {
        return (
            <>
                {rendererState.loadDocumentState === 'error' ? (
                    <MessagePanel
                        title="Failed to load PDF"
                        subtitle={rendererState.loadDocumentError}
                    />
                ) : null}
                <ConfirmationDialog
                    logic={rendererLogic.plugins.confirmation}
                />
            </>
        )
    }

    return (
        <>
            {
                <div
                    data-pdf-canvas-container=""
                    ref={containerRef}
                    className={cn(
                        'absolute inset-0 min-w-full w-full overflow-hidden',
                        pdfViewportTopInset == null && 'h-full min-h-full',
                    )}
                    style={
                        pdfViewportTopInset != null
                            ? { top: pdfViewportTopInset }
                            : undefined
                    }
                >
                    <PDFViewer
                        config={config}
                        style={{ height: '100%', width: '100%' }}
                        onReady={rendererLogic.handleEmbedPdfReady}
                    />
                </div>
            }
            {pdfDesktopToolbar}
            <ConfirmationDialog logic={rendererLogic.plugins.confirmation} />
        </>
    )
}
