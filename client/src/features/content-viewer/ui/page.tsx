import {
    getHighlightColorOptions,
    getPdfDrawingDefaultColorId,
} from './viewer-highlight-colors'
import { getFirstDocumentTitle } from './viewer-title'
import { useEffect, type FC } from 'react'
import { FullScreenOverlayFrame } from '@/features/global-ui-state/ui/full-screen-overlay/frame'
import { useFullScreenOverlayContext } from '@/features/global-ui-state/ui/full-screen-overlay'
import { useOverlay } from '@/features/core/ui/components/overlay'
import { Empty } from '@/features/core/ui/coss/empty'
import { Button } from '@/features/core/ui/coss/button'
import { Spinner } from '@/features/core/ui/coss/spinner'
import { cn } from '@/features/core/ui/coss/lib/utils'
import type {
    PhoneShellActionId,
    PhoneShellHostAdapter,
    PhoneShellMenuItem,
} from '@/features/in-page-ui/phone-shell/types'
import {
    MOBILE_SIDEBAR_MAX_VIEWPORT_WIDTH,
    PHONE_SHELL_BOTTOM_BAR_INSET,
    PHONE_SHELL_TOP_BAR_INSET,
} from '@/features/in-page-ui/phone-shell/types'
import { GlassButton } from '@/features/core/ui/project-registry/overlay-button/glass'

import { useNavigate, useSearchParams } from 'react-router-dom'
import type {
    ContentEntity,
    SelectorEntity,
} from '@app/common/features/page-interactions/types'
import { getContentEntityReferenceIds } from '@app/common/features/page-interactions/types'
import { DEFAULT_HIGHLIGHT_COLORS } from '@app/common/features/users/types'

import type { OptionsContextType } from '@/options-script/types'
import type { PdfToolbarControls, ViewerYoutubeToolMode } from '../types'
import {
    resolveContentEntityByAnyId,
    resolveCurrentContentEntity,
} from '@/features/global-ui-state/ui/base-logic'

import {
    PDF_EDIT_SHAPE_TOOLS,
    PDF_EDIT_TEXT_TOOLS,
    PdfToolsSheet,
} from '../backends/pdf'
import { getDashboardViewState } from '@/utils/dashboard-view-state'
import type { ReaderSidebarContent } from '@/features/reader-sidebar/types'
import { useFullScreenOverlayState } from '@/features/global-ui-state/ui/full-screen-overlay/use-full-screen-overlay-state'
import type { FullScreenOverlayStore } from '@/features/global-ui-state/ui/full-screen-overlay/full-screen-overlay-store'
import { useUICapabilities } from '@/ui-scripts/ui-capabilities'
import { extractYoutubeIdFromUrl } from '@app/common/utils/url-utils/youtube-url'
import {
    getViewerToolModeForSharedLinkMode,
    normalizeSharedLinkUrlMode,
    type SharedLinkUrlMode,
} from '@app/common/features/sharing/shared-link-url'
import { buildViewerSidebarRequest } from '../viewer-sidebar-adapter'
import { ViewerSidebarHost } from './viewer-sidebar-host'
import { PdfDesktopToolbar } from '../backends/pdf/ui/desktop-toolbar'
import { ChevronLeftIcon } from '@/features/icons'
import { ContentViewerPageLogic } from './content-viewer-page-logic'
import {
    PDF_SPREAD_MODE_OPTIONS,
    PDF_SCROLL_STRATEGY_OPTIONS,
    type PdfToolbarLogic,
} from './pdf-toolbar-logic'
import { getDocumentRendererKey } from './document-renderer-key'
import type { ViewerResolution } from './page-model'
import {
    canOpenOriginalSourceUrl,
    isUnsavedYoutubeViewerEntity,
} from './page-document-helpers'
import { useLogic } from '@/features/core/logic/use-logic'
import { useLogicState } from '@/features/core/logic/use-logic-state'

type ViewerPageProps = {
    context: OptionsContextType
    onLastBack?: () => void
    routeContentId?: string
    routeUrl?: string
    routeSelectorId?: string
    routeMode?: SharedLinkUrlMode
    isRouteUrlImportManaged?: boolean
    onSavedContentEntityId?: (contentId: string) => void
    sharedContentId?: string
    publicNoteId?: string
    sharedPublicToken?: string
    sharedResourceId?: string
    sharedToolMode?: ViewerYoutubeToolMode
}

function parseViewerYoutubeToolMode(
    value: string | null,
): ViewerYoutubeToolMode | null {
    if (value === 'transcript' || value === 'transcribe') {
        return 'transcript'
    }

    return value === 'summary' || value === 'notes' ? value : null
}

const ViewerFullScreenOverlayState: FC<{
    store: FullScreenOverlayStore
}> = ({ store }) => {
    const fullScreenOverlay = useFullScreenOverlayState(store)
    const { fullScreenOverlayRegistry } = useUICapabilities().inPageUi

    const dialogOverlay1Context = useFullScreenOverlayContext()
    const dialogOverlay1 = useOverlay({
        kind: 'dialog',
        portalToDocumentBody:
            fullScreenOverlay?.portalContainer === 'document-body',
        isOpen:
            fullScreenOverlay != null && !(fullScreenOverlay?.closing ?? false),
        onClose: dialogOverlay1Context.globalLogic.hideFullScreenOverlay,
        shouldClose: () =>
            (fullScreenOverlay?.dismissible ?? true) && (() => true)(),
        closeOnClickOutside:
            (fullScreenOverlay?.dismissible ?? true) &&
            !(fullScreenOverlay?.isClickThrough ?? false),
        closeOnFocusOut: false,
        restoreFocus: !(fullScreenOverlay?.isClickThrough ?? false),
        disableOverlayRegistration: !(fullScreenOverlay?.dismissible ?? true),
        portalContainer:
            fullScreenOverlay?.portalContainer === 'document-body'
                ? undefined
                : dialogOverlay1Context.shadowRoot,
        documentSurface: undefined,
        zIndex: undefined,
    })
    const DialogOverlay1Content =
        fullScreenOverlayRegistry[fullScreenOverlay?.type ?? '']
    return fullScreenOverlay ? (
        <FullScreenOverlayFrame
            overlay={fullScreenOverlay}
            binding={dialogOverlay1}
            content={DialogOverlay1Content}
            modal={dialogOverlay1.modal}
        />
    ) : null
}

const ViewerFullScreenOverlay: FC<{
    store?: FullScreenOverlayStore
}> = ({ store }) => {
    if (!store) {
        return null
    }

    return <ViewerFullScreenOverlayState store={store} />
}

const PHONE_READER_WEB_ACTION_IDS: PhoneShellActionId[] = [
    'ask',
    'notes',
    'search',
    'tags',
    'savePage',
]

const PHONE_READER_PDF_ACTION_IDS: PhoneShellActionId[] = [
    'ask',
    'notes',
    'tools',
    'search',
    'tags',
]

/**
 * The PDF options of the phone "…" sheet: the actions of the desktop "More"
 * menu, with the Zoom, Export and Page Settings submenus as plain items.
 */
function buildPhonePdfMenuItems(params: {
    pdfToolbar: PdfToolbarLogic
    pdfToolbarControls: PdfToolbarControls
    pdfNavigationLocked: boolean
    canDownloadOriginalPdf: boolean
    onDownloadOriginalPdf: () => void
}): PhoneShellMenuItem[] {
    const { pdfToolbar, pdfToolbarControls, pdfNavigationLocked } = params
    const items: PhoneShellMenuItem[] = [
        {
            id: 'pdf-chapters',
            label: 'Chapters',
            onSelect: () => pdfToolbarControls.toggleChapters(),
        },
        {
            id: 'pdf-search',
            label: 'Search in PDF',
            onSelect: () => pdfToolbar.togglePdfSearchPanel(),
        },
    ]

    // Zoom needs navigation; an active edit tool locks it.
    if (!pdfNavigationLocked) {
        items.push(
            {
                id: 'pdf-zoom-in',
                label: 'Zoom in',
                onSelect: () => pdfToolbar.stepPdfZoom(1, pdfNavigationLocked),
            },
            {
                id: 'pdf-zoom-out',
                label: 'Zoom out',
                onSelect: () => pdfToolbar.stepPdfZoom(-1, pdfNavigationLocked),
            },
            ...pdfToolbarControls.zoomPresets
                .filter((preset) => typeof preset.value === 'string')
                .map((preset) => ({
                    id: `pdf-zoom-${preset.name}`,
                    label: `Zoom: ${preset.name}`,
                    onSelect: () =>
                        pdfToolbar.applyPdfZoomPreset(
                            preset.value,
                            pdfNavigationLocked,
                        ),
                })),
        )
    }

    items.push(
        {
            id: 'pdf-open',
            label: 'Open',
            onSelect: () => pdfToolbar.openPdfFileDialog(),
        },
        {
            id: 'pdf-close',
            label: 'Close',
            onSelect: () => pdfToolbar.runPdfViewerOption('closeDocument'),
        },
        {
            id: 'pdf-print',
            label: 'Print',
            onSelect: () => pdfToolbar.runPdfViewerOption('openPrintDialog'),
        },
        {
            id: 'pdf-security',
            label: 'Security',
            onSelect: () => pdfToolbar.runPdfViewerOption('openSecurityDialog'),
        },
        {
            id: 'pdf-screenshot',
            label: 'Screenshot',
            onSelect: () =>
                pdfToolbar.runPdfViewerOption('toggleScreenshotCapture'),
        },
    )

    if (params.canDownloadOriginalPdf) {
        items.push({
            id: 'download-original-pdf',
            label: 'Download original PDF',
            onSelect: params.onDownloadOriginalPdf,
        })
    }

    for (const [mode, label] of PDF_SPREAD_MODE_OPTIONS) {
        if (pdfToolbarControls.pageSettings.spreadMode !== mode) {
            items.push({
                id: `pdf-spread-${mode}`,
                label: `Page layout: ${label}`,
                onSelect: () => pdfToolbarControls.setSpreadMode(mode),
            })
        }
    }
    for (const [strategy, label] of PDF_SCROLL_STRATEGY_OPTIONS) {
        if (pdfToolbarControls.pageSettings.scrollStrategy !== strategy) {
            items.push({
                id: `pdf-scroll-${strategy}`,
                label: `Scroll layout: ${label}`,
                onSelect: () => pdfToolbarControls.setScrollStrategy(strategy),
            })
        }
    }

    items.push({
        id: 'pdf-fullscreen',
        label: 'Fullscreen',
        onSelect: () => pdfToolbar.runPdfViewerOption('toggleFullscreen'),
    })

    return items
}

function buildPhoneShellMenuItems(params: {
    isPdfDocument: boolean
    isTwitterDocument: boolean
    resolution: ViewerResolution | null
    pdfToolbar: PdfToolbarLogic
    pdfToolbarControls: PdfToolbarControls | null
    pdfNavigationLocked: boolean
    onOpenOriginal: (sourceUrl: string) => void
    onDownloadOriginalPdf: () => void
}): PhoneShellMenuItem[] {
    const sourceUrl = params.resolution?.resolvedDocument.sourceUrl

    if (params.isPdfDocument) {
        if (params.pdfToolbarControls != null) {
            return buildPhonePdfMenuItems({
                pdfToolbar: params.pdfToolbar,
                pdfToolbarControls: params.pdfToolbarControls,
                pdfNavigationLocked: params.pdfNavigationLocked,
                canDownloadOriginalPdf: canDownloadPdfFromViewer(
                    params.resolution,
                ),
                onDownloadOriginalPdf: params.onDownloadOriginalPdf,
            })
        }
        return canDownloadPdfFromViewer(params.resolution)
            ? [
                  {
                      id: 'download-original-pdf',
                      label: 'Download original PDF',
                      onSelect: params.onDownloadOriginalPdf,
                  },
              ]
            : []
    }

    if (
        !params.isTwitterDocument &&
        sourceUrl &&
        canOpenOriginalSourceUrl(sourceUrl)
    ) {
        return [
            {
                id: 'open-original',
                label: 'Open original',
                onSelect: () => params.onOpenOriginal(sourceUrl),
            },
        ]
    }

    return []
}

function canDownloadPdfFromViewer(
    resolution: ViewerResolution | null | undefined,
): boolean {
    return resolution != null
}

function isSelectorEntity(
    entity: ContentEntity | null | undefined,
): entity is SelectorEntity {
    return entity?.type === 'selector'
}

export const ContentViewerPage: FC<ViewerPageProps> = ({
    context,
    onLastBack,
    routeContentId,
    routeUrl,
    routeSelectorId,
    routeMode,
    isRouteUrlImportManaged,
    onSavedContentEntityId,
    sharedContentId,
    publicNoteId,
    sharedPublicToken,
    sharedResourceId,
    sharedToolMode,
}) => {
    const [searchParams, setSearchParams] = useSearchParams()
    const viewerSharedResourceId =
        (sharedResourceId ?? searchParams.get('sharedResourceId')?.trim()) ||
        undefined

    const globalState = useLogicState(context.globalLogic)
    const deviceInfo = globalState.deviceInfo
    const contentEntities = globalState.contentEntities
    const currentViewerContentEntityKey = globalState.currentContentEntity
    const referencesByContentEntityId = globalState.referencesByContentEntityId
    const viewportWidth =
        deviceInfo?.viewportWidth ??
        (typeof window === 'undefined' ? 1024 : window.innerWidth)
    const viewerViewState = getDashboardViewState({
        deviceInfo,
        forceMobile:
            deviceInfo?.presentation === 'touch' ||
            deviceInfo?.isMobilePreview === true,
        viewportHeight:
            deviceInfo?.viewportHeight ??
            (typeof window === 'undefined' ? 768 : window.innerHeight),
        viewportWidth,
    })
    const isMobilePhone =
        viewerViewState.viewType === 'mobilePhone' ||
        viewportWidth <= MOBILE_SIDEBAR_MAX_VIEWPORT_WIDTH
    const isTouchDevice = deviceInfo?.isTouchDevice === true
    const navigate = useNavigate()
    const queryInviteToken = searchParams.get('invite')?.trim() || undefined
    const viewerPublicToken = sharedPublicToken?.trim() ?? queryInviteToken
    const viewerPublicNoteId = publicNoteId?.trim() || undefined
    const contentId =
        sharedContentId ??
        routeContentId ??
        searchParams.get('contentId')?.trim() ??
        null
    const url = routeUrl ?? searchParams.get('url')?.trim() ?? null
    const selectorId = routeSelectorId ?? searchParams.get('selectorId')
    const demoId = searchParams.get('demo')?.trim() || null
    const sidebarMode =
        routeMode === 'ask' || searchParams.get('sidebarMode') === 'ai-chat'
            ? 'agent-chat'
            : null
    const routeToolMode = routeMode
        ? getViewerToolModeForSharedLinkMode(routeMode)
        : null
    const queryToolMode = getViewerToolModeForSharedLinkMode(
        normalizeSharedLinkUrlMode(searchParams.get('mode'), 'notes'),
    )
    const toolMode =
        sharedToolMode ??
        routeToolMode ??
        parseViewerYoutubeToolMode(searchParams.get('toolMode')) ??
        (searchParams.has('mode') ? queryToolMode : null)
    const initialTranscriptReaderContent: ReaderSidebarContent | null =
        toolMode !== 'transcript' || url == null
            ? null
            : (() => {
                  const videoId = extractYoutubeIdFromUrl(url)
                  return videoId
                      ? {
                            type: 'youtube-transcript' as const,
                            videoId,
                            sourceUrl: url,
                        }
                      : null
              })()
    const shouldDeferViewerAutoSaveToTranscriptReader =
        initialTranscriptReaderContent != null
    const explicitOpenSidebarParam = searchParams.get('openSidebar')
    const agentSessionId = searchParams.get('agentSessionId')?.trim() || null
    const chatThreadId = searchParams.get('chatThreadId')?.trim() || null
    const hasExplicitSidebarRouteIntent =
        toolMode != null ||
        sidebarMode != null ||
        agentSessionId != null ||
        chatThreadId != null
    const shouldOpenSidebarInitially =
        explicitOpenSidebarParam === 'true' ||
        (explicitOpenSidebarParam !== 'false' &&
            (!isMobilePhone || hasExplicitSidebarRouteIntent))
    const initialSidebarRequest = buildViewerSidebarRequest({
        shouldOpenSidebar: shouldOpenSidebarInitially,
        toolMode,
        sidebarMode,
        agentSessionId,
        chatThreadId,
        transcriptReaderContent: initialTranscriptReaderContent,
    })
    const initialSidebarDefaultTab =
        initialSidebarRequest?.kind === 'agent-chat' ||
        initialSidebarRequest?.kind === 'summary'
            ? 'agent-chat'
            : initialSidebarRequest?.kind === 'transcript'
              ? 'reader'
              : 'notes'
    const settingsPluginState = useLogicState(
        context.globalLogic.plugins.settings,
    )
    const highlightColors = settingsPluginState.settings?.highlightColors
    const highlightColorOptions = getHighlightColorOptions(highlightColors)
    const defaultPdfDrawingColorId =
        getPdfDrawingDefaultColorId(highlightColors)
    const { logic, state } = useLogic({
        LogicClass: ContentViewerPageLogic,
        deps: {},
        inputs: {
            context,
            contentId,
            url,
            demoId,
            selectorId,
            searchParams,
            setSearchParams,
            onSavedContentEntityId,
            viewerPublicToken,
            viewerPublicNoteId,
            viewerSharedResourceId,
            isRouteUrlImportManaged,
            shouldDeferViewerAutoSaveToTranscriptReader,
            defaultPdfDrawingColorId,
            toolMode,
            initialSidebarRequest,
            onLastBack,
            navigate,
        },
    })
    const {
        loadState,
        loadError,
        fileRequest,
        backendContentEntity,
        resolution,
        documentRenderCycle,
        selectedLocalFile,
        pdfDownloadState,
        isViewerSidebarResizing,
    } = state
    const pdfToolbarLogic = logic.pdfToolbar
    const {
        pdfZoomPercent,
        isPdfDrawingActive,
        isPdfManualImageActive,
        pdfDrawingColorId,
        pdfColorSelectionError,
        isPdfDialogOpen,
        pdfToolbarControls,
    } = useLogicState(pdfToolbarLogic)
    const {
        setDocumentRenderCycle,
        setSelectedLocalFile,
        setIsViewerSidebarResizing,
    } = logic
    const viewerNotesSource = logic.getViewerNotesSource(
        { viewerPublicToken, viewerPublicNoteId, viewerSharedResourceId },
        state,
    )
    const viewerNotesSourceContextKey = viewerNotesSource.key
    const { localFileInputRef, viewerLayoutRef, documentSurfaceRef } = logic
    const documentType = resolution?.resolvedDocument.entity.type ?? null
    const mobileYoutubeReader =
        isMobilePhone &&
        (documentType === 'youtube' || documentType === 'youtubeShorts')
    const DocumentRenderer = resolution?.backend.DocumentRenderer
    const isPdfDocument = documentType === 'pdf'
    const isTwitterDocument = documentType === 'twitter'
    const routeContentEntity =
        backendContentEntity ??
        (contentId == null ? null : (contentEntities?.[contentId] ?? null))
    const currentMetadataContentEntity = resolveCurrentContentEntity({
        currentContentEntity: currentViewerContentEntityKey,
        contentEntities,
    })
    const isPdfViewerIntent =
        isPdfDocument ||
        routeContentEntity?.type === 'pdf' ||
        /\.pdf(?:[?#].*)?$/i.test(url ?? '')
    const currentViewerContentEntityId = currentViewerContentEntityKey ?? null
    const resolvedViewerContentEntityId =
        resolution?.resolvedDocument.entity.id ?? null
    const isWaitingForSummaryYoutubeHydration =
        toolMode === 'summary' &&
        isUnsavedYoutubeViewerEntity(resolution?.resolvedDocument.entity)
    const hasResolvedDesktopSidebarEntity =
        loadState === 'success' &&
        resolution?.resolvedDocument.entity != null &&
        !isWaitingForSummaryYoutubeHydration
    const viewerMetadataEntities = [
        resolution?.resolvedDocument.entity,
        routeContentEntity,
        currentMetadataContentEntity,
    ]
    const documentTitle = getFirstDocumentTitle(viewerMetadataEntities)
    const selectedPdfDrawingColor =
        highlightColorOptions.find(
            (color) => Number(color.id) === pdfDrawingColorId,
        ) ??
        highlightColorOptions.find(
            (color) => Number(color.id) === defaultPdfDrawingColorId,
        ) ??
        highlightColorOptions[0]
    const selectedPdfActionColorValue =
        selectedPdfDrawingColor?.value ?? DEFAULT_HIGHLIGHT_COLORS[1].value
    const pdfEditToolConfigs = [...PDF_EDIT_TEXT_TOOLS, ...PDF_EDIT_SHAPE_TOOLS]
    const activePdfAnnotationTool = [
        ...(pdfToolbarControls?.annotationTools ?? []),
        ...(pdfToolbarControls?.shapeTools ?? []),
    ].find((tool) => tool.active)
    const activePdfAnnotationToolId = activePdfAnnotationTool?.id
    const activePdfEditTool =
        pdfEditToolConfigs.find(
            (toolConfig) => toolConfig.id === activePdfAnnotationToolId,
        ) ?? null
    const pdfNavigationLocked =
        isPdfDocument && isTouchDevice && activePdfEditTool != null
    const pdfAnnotationEditorMode: 'none' | 'ink' | 'stamp' = isPdfDrawingActive
        ? 'ink'
        : isPdfManualImageActive
          ? 'stamp'
          : 'none'
    const currentViewerSelectorCount =
        currentViewerContentEntityId == null
            ? 0
            : getContentEntityReferenceIds(
                  referencesByContentEntityId?.[currentViewerContentEntityId]
                      ?.contentEntityIds,
              ).reduce((count, entityId) => {
                  const entity = contentEntities[entityId]
                  return entity?.type === 'selector' ? count + 1 : count
              }, 0)
    const deepLinkedSelector = selectorId
        ? contentEntities?.[selectorId]
        : undefined
    const deepLinkedSelectorReady = isSelectorEntity(deepLinkedSelector)

    const handleOriginalPdfDownload = () =>
        logic.downloadOriginalPdfFromViewer()
    const {
        setPdfToolbarControls,
        openPdfAnnotationStyleMenu,
        applyPdfToolbarColorSelection,
    } = pdfToolbarLogic
    const sourceUrl = resolution?.resolvedDocument.sourceUrl
    const originalUrl =
        !isPdfDocument &&
        !isTwitterDocument &&
        canOpenOriginalSourceUrl(sourceUrl)
            ? sourceUrl
            : undefined
    const handleHeaderBack = () =>
        logic.goBackFromHeader(isTwitterDocument, isMobilePhone)
    const viewerNotesContentEntityId =
        currentViewerContentEntityId ?? resolvedViewerContentEntityId
    const phoneShellMenuItems = isMobilePhone
        ? buildPhoneShellMenuItems({
              isPdfDocument,
              isTwitterDocument,
              resolution,
              pdfToolbar: pdfToolbarLogic,
              pdfToolbarControls,
              pdfNavigationLocked,
              onOpenOriginal: (sourceUrl) =>
                  logic.openOriginalSourceUrl(sourceUrl),
              onDownloadOriginalPdf: () => {
                  void handleOriginalPdfDownload()
              },
          })
        : []
    const phoneShellAdapter: PhoneShellHostAdapter | undefined = isMobilePhone
        ? {
              title: documentTitle ?? null,
              canGoBack: true,
              onBack: handleHeaderBack,
              actionIds: mobileYoutubeReader
                  ? ['notes', 'ask', 'tags', 'transcript', 'savePage']
                  : isPdfViewerIntent
                    ? PHONE_READER_PDF_ACTION_IDS
                    : PHONE_READER_WEB_ACTION_IDS,
              openSummary: mobileYoutubeReader
                  ? logic.openMobileSummary
                  : undefined,
              menuItems:
                  phoneShellMenuItems.length > 0
                      ? phoneShellMenuItems
                      : undefined,
              openNotes:
                  viewerNotesContentEntityId == null
                      ? undefined
                      : () =>
                            logic.openMobileViewerSidebar(
                                viewerNotesContentEntityId,
                                viewerNotesSource.context,
                            ),
              renderToolsSheet: isPdfViewerIntent
                  ? () => (
                        <PdfToolsSheet
                            pdfToolbarControls={pdfToolbarControls}
                            colors={highlightColorOptions}
                            selectedColorId={Number(
                                selectedPdfDrawingColor?.id ??
                                    pdfDrawingColorId,
                            )}
                            isTouchDevice={isTouchDevice}
                            onSelectTool={(toolConfig) =>
                                pdfToolbarLogic.selectPdfEditTool(
                                    toolConfig,
                                    isTouchDevice,
                                )
                            }
                            onClearTool={() => {
                                pdfToolbarControls?.setAnnotationTool(null)
                            }}
                            onSelectColor={applyPdfToolbarColorSelection}
                            colorError={pdfColorSelectionError}
                        />
                    )
                  : undefined,
              defaultSearchScope: 'page',
              // EmbedPDF's dialogs fill the screen on phones; the bars would cover them.
              barsPlacement: isPdfDialogOpen ? 'none' : 'shell',
          }
        : undefined

    const hasDocumentRendered = documentRenderCycle > 0
    // Keep the loading overlay until the PDF renderer reports a ready tile,
    // a document error, or initial layout with no tiling. If tiling is
    // available, the renderer also reports after a timeout from initial layout.
    const showDocumentLoadingOverlay =
        loadState === 'pristine' ||
        loadState === 'running' ||
        (loadState === 'success' && isPdfDocument && !hasDocumentRendered)

    // Effect: document.body "data-memex-viewer-document-type" attribute that page styles read for the shown document type.
    useEffect(
        () => logic.applyViewerDocumentType(documentType),
        [logic, documentType],
    )
    // Effect: browser tab title while the document is open.
    useEffect(() => {
        logic.syncBrowserDocumentTitle(documentTitle)
    }, [logic, documentTitle])
    // Effect: highlight renderer of the document DOM; a PDF draws its own highlights, so the web ones are cleared.
    useEffect(() => {
        if (isPdfDocument) {
            context.events.emitDetached({ type: 'clearRenderedHighlights' })
        }
    }, [context.events, isPdfDocument])
    // Effect: highlight renderer of the document DOM, redrawn after each committed render of a web document.
    useEffect(() => {
        if (!hasDocumentRendered || isPdfDocument) {
            return
        }

        context.events.emitDetached({ type: 'rerenderHighlights' })
    }, [
        context.events,
        hasDocumentRendered,
        // oxlint-disable-next-line react/exhaustive-effect-dependencies -- each render of the document draws new highlights
        documentRenderCycle,
        isPdfDocument,
    ])
    // Effect: highlight renderer of the document DOM; scrolls to the route's highlight once the document shows it.
    useEffect(() => {
        logic.scrollToDeepLinkedSelector({
            selectorId,
            deepLinkedSelectorReady,
            hasDocumentRendered,
            isPdfDocument,
        })
    }, [
        logic,
        deepLinkedSelectorReady,
        hasDocumentRendered,
        isPdfDocument,
        selectorId,
    ])
    // Effect: highlight renderer of the document DOM, redrawn now and after a 120 ms timer when the content changes.
    useEffect(() => {
        if (!hasDocumentRendered || isPdfDocument) {
            return
        }

        context.events.emitDetached({ type: 'rerenderHighlights' })

        const delayedRerenderTimeout = window.setTimeout(() => {
            context.events.emitDetached({ type: 'rerenderHighlights' })
        }, 120)

        return () => {
            window.clearTimeout(delayedRerenderTimeout)
        }
    }, [
        context.events,
        // oxlint-disable-next-line react/exhaustive-effect-dependencies -- each render of a document draws new highlights
        currentViewerContentEntityId,
        documentRenderCycle,
        hasDocumentRendered,
        isPdfDocument,
    ])
    // Effect: highlight renderer of the document DOM, redrawn when the document gains or changes highlights.
    useEffect(() => {
        logic.rerenderHighlightsForSelectorCount({
            currentViewerContentEntityId,
            currentViewerSelectorCount,
            hasDocumentRendered,
            isPdfDocument,
        })
    }, [
        logic,
        currentViewerContentEntityId,
        currentViewerSelectorCount,
        hasDocumentRendered,
        isPdfDocument,
    ])

    return (
        <div
            ref={viewerLayoutRef}
            className="grid h-dvh grid-cols-1 grid-rows-1 overflow-hidden"
        >
            <div
                className="relative col-start-1 row-start-1 min-h-0 min-w-0 overflow-hidden"
                style={
                    isMobilePhone && !isPdfDocument
                        ? { marginTop: PHONE_SHELL_TOP_BAR_INSET }
                        : undefined
                }
            >
                {!isMobilePhone && (
                    <GlassButton
                        size="icon"
                        className="absolute left-2 top-2 z-10"
                        aria-label={
                            isTwitterDocument ? 'Back to Twitter' : 'Back'
                        }
                        onClick={handleHeaderBack}
                    >
                        <ChevronLeftIcon />
                    </GlassButton>
                )}
                <main
                    ref={documentSurfaceRef}
                    className={cn(
                        'relative min-w-0 h-full overflow-hidden overscroll-contain p-0',
                    )}
                    style={{
                        contain: isPdfDocument ? 'none' : 'layout paint style',
                    }}
                >
                    {loadState === 'error' ? (
                        <Empty className="min-h-60">
                            {loadError ?? 'Failed to load document'}
                            {fileRequest ? (
                                <>
                                    <input
                                        type="file"
                                        accept={fileRequest.accept}
                                        onChange={(event) => {
                                            const file =
                                                event.target.files?.[0] ?? null
                                            setSelectedLocalFile(file)
                                        }}
                                        ref={localFileInputRef}
                                        className={cn('hidden')}
                                    />
                                    <Button
                                        variant="secondary"
                                        size="default"
                                        onClick={() =>
                                            localFileInputRef.current?.click()
                                        }
                                        type="button"
                                    >
                                        {fileRequest.buttonLabel}
                                    </Button>
                                </>
                            ) : null}
                        </Empty>
                    ) : null}
                    {loadState === 'success' &&
                    resolution != null &&
                    DocumentRenderer ? (
                        <DocumentRenderer
                            key={getDocumentRendererKey(resolution)}
                            context={context}
                            resolvedDocument={resolution.resolvedDocument}
                            mobileYoutubeReader={mobileYoutubeReader}
                            toolMode={toolMode ?? undefined}
                            pdfDesktopToolbar={
                                isPdfDocument && !isMobilePhone ? (
                                    <PdfDesktopToolbar
                                        shouldUseHoverInteractions={
                                            viewerViewState.shouldUseHoverInteractions
                                        }
                                        pdfToolbarLogic={pdfToolbarLogic}
                                        pdfNavigationLocked={
                                            pdfNavigationLocked
                                        }
                                        isTouchDevice={isTouchDevice}
                                        activePdfEditTool={activePdfEditTool}
                                        highlightColorOptions={
                                            highlightColorOptions
                                        }
                                        selectedPdfDrawingColor={
                                            selectedPdfDrawingColor
                                        }
                                        selectedPdfActionColorValue={
                                            selectedPdfActionColorValue
                                        }
                                        downloading={
                                            pdfDownloadState === 'running'
                                        }
                                        handleOriginalPdfDownload={
                                            handleOriginalPdfDownload
                                        }
                                    />
                                ) : undefined
                            }
                            pdfZoomPercent={
                                isPdfDocument
                                    ? (pdfZoomPercent ?? undefined)
                                    : undefined
                            }
                            pdfAnnotationEditorMode={
                                isPdfDocument
                                    ? pdfAnnotationEditorMode
                                    : undefined
                            }
                            pdfAnnotationColorId={
                                isPdfDocument ? pdfDrawingColorId : undefined
                            }
                            pdfAnnotationColor={
                                isPdfDocument
                                    ? selectedPdfActionColorValue
                                    : undefined
                            }
                            pdfConfirmTextMarkupAnnotations={
                                isPdfDocument ? isMobilePhone : undefined
                            }
                            pdfPageControlsBottomInset={
                                isPdfDocument && isMobilePhone
                                    ? PHONE_SHELL_BOTTOM_BAR_INSET
                                    : undefined
                            }
                            pdfViewportTopInset={
                                isPdfDocument && isMobilePhone
                                    ? PHONE_SHELL_TOP_BAR_INSET
                                    : undefined
                            }
                            onPdfDialogOpenChange={
                                isPdfDocument
                                    ? pdfToolbarLogic.setPdfDialogOpen
                                    : undefined
                            }
                            pdfNavigationLocked={
                                isPdfDocument ? pdfNavigationLocked : undefined
                            }
                            onDocumentRendered={() =>
                                setDocumentRenderCycle((current) => current + 1)
                            }
                            onPdfToolbarControlsChanged={setPdfToolbarControls}
                            onPdfAnnotationStyleMenuRequested={
                                openPdfAnnotationStyleMenu
                            }
                        />
                    ) : null}
                    {showDocumentLoadingOverlay ? (
                        <div
                            role="status"
                            aria-label="Loading document"
                            className={cn(
                                'absolute inset-0 z-2 grid place-items-center w-full min-w-full h-full min-h-full bg-card',
                            )}
                        >
                            <Spinner role="status" aria-label="Loading" />
                        </div>
                    ) : null}
                    {isViewerSidebarResizing ? (
                        <div
                            data-testid="viewer-document-pointer-shield"
                            aria-hidden="true"
                            className={cn(
                                'absolute inset-0 z-3 cursor-ew-resize bg-transparent',
                            )}
                        />
                    ) : null}
                </main>
            </div>
            <ViewerSidebarHost
                context={context}
                viewerLayoutRef={viewerLayoutRef}
                documentSurfaceRef={documentSurfaceRef}
                isMobilePhone={isMobilePhone}
                viewportWidth={viewportWidth}
                isPdfDocument={isPdfDocument}
                initiallyOpen={shouldOpenSidebarInitially}
                originalUrl={originalUrl}
                hasResolvedSidebarEntity={hasResolvedDesktopSidebarEntity}
                resolvedContentEntityId={resolvedViewerContentEntityId}
                sourceContextKey={viewerNotesSourceContextKey}
                defaultTab={initialSidebarDefaultTab}
                onSidebarReady={logic.onPreviewSidebarReady}
                phoneShellAdapter={phoneShellAdapter}
                onResizeActiveChange={setIsViewerSidebarResizing}
            />
            <ViewerFullScreenOverlay
                store={context.globalLogic.fullScreenOverlayStore}
            />
        </div>
    )
}
