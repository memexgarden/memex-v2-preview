import {
  getHighlightColorOptions,
  getPdfDrawingDefaultColorId,
} from "./viewer-highlight-colors";
import { getFirstDocumentTitle } from "./viewer-title";
import { type FC } from "react";
import { Empty } from "@/features/core/ui/coss/empty";
import { Button } from "@/features/core/ui/coss/button";
import { Spinner } from "@/features/core/ui/coss/spinner";
import { cn } from "@/features/core/ui/coss/lib/utils";
import {
  MOBILE_SIDEBAR_MAX_VIEWPORT_WIDTH,
  PHONE_SHELL_BOTTOM_BAR_INSET,
  PHONE_SHELL_TOP_BAR_INSET,
} from "@/features/in-page-ui/ui/phone-shell/types";
import { GlassButton } from "@/features/core/ui/project-registry/overlay-button/glass";

import { useNavigate, useSearchParams } from "react-router-dom";
import type {
  ContentEntity,
  SelectorEntity,
} from "@app/common/features/page-interactions/types";
import { getContentEntityReferenceIds } from "@app/common/features/page-interactions/types";
import { DEFAULT_HIGHLIGHT_COLORS } from "@app/common/features/users/types";

import type { PageBridgeRuntime } from "@/features/mobile-sidebar-page/types";
import type { OptionsContextType } from "@/features/core/live/options-script/types";
import type { ViewerYoutubeToolMode } from "../types";
import {
  resolveContentEntityByAnyId,
  resolveCurrentContentEntity,
} from "@/features/core/utils/content-entity-cache";

import {
  PDF_EDIT_SHAPE_TOOLS,
  PDF_EDIT_TEXT_TOOLS,
} from "../utils/pdf-backend";
import { getDashboardViewState } from "@/features/core/utils/dashboard-view-state";
import { type SharedLinkUrlMode } from "@app/common/features/core/utils/content/shared-link-url";
import { getViewerRouteState } from "./viewer-route-state";
import { ViewerSidebarHost } from "./viewer-sidebar-host";
import { PdfDesktopToolbar } from "./desktop-toolbar";
import { ChevronLeftIcon } from "@/features/icons/ui";
import { ContentViewerPageLogic } from "./content-viewer-page-logic";
import { getDocumentRendererKey } from "./document-renderer-key";
import { buildViewerPhoneShellAdapter } from "./viewer-phone-shell-adapter";
import { ViewerFullScreenOverlay } from "./viewer-full-screen-overlay";
import { useViewerDocumentEffects } from "./use-viewer-document-effects";
import {
  canOpenOriginalSourceUrl,
  isUnsavedYoutubeViewerEntity,
} from "./page-document-helpers";
import { useLogic } from "@/features/core/logic/use-logic";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";

export type ViewerPageProps = {
  context: OptionsContextType;
  pageBridgeRuntime: PageBridgeRuntime;
  onLastBack?: () => void;
  routeContentId?: string;
  routeUrl?: string;
  routeSelectorId?: string;
  routeMode?: SharedLinkUrlMode;
  isRouteUrlImportManaged?: boolean;
  onSavedContentEntityId?: (contentId: string) => void;
  takeOpenedEntity?: (contentId: string) => ContentEntity | null;
  sharedContentId?: string;
  publicNoteId?: string;
  sharedPublicToken?: string;
  sharedResourceId?: string;
  sharedToolMode?: ViewerYoutubeToolMode;
};

function isSelectorEntity(
  entity: ContentEntity | null | undefined,
): entity is SelectorEntity {
  return entity?.type === "selector";
}

export const ContentViewerPage: FC<ViewerPageProps> = ({
  context,
  pageBridgeRuntime,
  onLastBack,
  routeContentId,
  routeUrl,
  routeSelectorId,
  routeMode,
  isRouteUrlImportManaged,
  onSavedContentEntityId,
  takeOpenedEntity,
  sharedContentId,
  publicNoteId,
  sharedPublicToken,
  sharedResourceId,
  sharedToolMode,
}) => {
  const [searchParams, setSearchParams] = useSearchParams();
  const viewerSharedResourceId =
    (sharedResourceId ?? searchParams.get("sharedResourceId")?.trim()) ||
    undefined;

  const globalState = useLogicState(context.globalLogic);
  const deviceInfo = globalState.deviceInfo;
  const contentEntities = globalState.contentEntities;
  const currentViewerContentEntityKey = globalState.currentContentEntity;
  const referencesByContentEntityId = globalState.referencesByContentEntityId;
  const viewportWidth =
    deviceInfo?.viewportWidth ??
    (typeof window === "undefined" ? 1024 : window.innerWidth);
  const viewerViewState = getDashboardViewState({
    deviceInfo,
    forceMobile:
      deviceInfo?.presentation === "touch" ||
      deviceInfo?.isMobilePreview === true,
    viewportHeight:
      deviceInfo?.viewportHeight ??
      (typeof window === "undefined" ? 768 : window.innerHeight),
    viewportWidth,
  });
  const isMobilePhone =
    viewerViewState.viewType === "mobilePhone" ||
    viewportWidth <= MOBILE_SIDEBAR_MAX_VIEWPORT_WIDTH;
  const isTouchDevice = deviceInfo?.isTouchDevice === true;
  const navigate = useNavigate();
  const queryInviteToken = searchParams.get("invite")?.trim() || undefined;
  const viewerPublicToken = sharedPublicToken?.trim() ?? queryInviteToken;
  const viewerPublicNoteId = publicNoteId?.trim() || undefined;
  const {
    contentId,
    url,
    selectorId,
    demoId,
    toolMode,
    shouldDeferViewerAutoSaveToTranscriptReader,
    shouldOpenSidebarInitially,
    initialSidebarRequest,
    initialSidebarDefaultTab,
  } = getViewerRouteState({
    searchParams,
    routeContentId,
    routeUrl,
    routeSelectorId,
    routeMode,
    sharedContentId,
    sharedToolMode,
    isMobilePhone,
  });
  const settingsPluginState = useLogicState(
    context.globalLogic.plugins.settings,
  );
  const highlightColors = settingsPluginState.settings?.highlightColors;
  const highlightColorOptions = getHighlightColorOptions(highlightColors);
  const defaultPdfDrawingColorId = getPdfDrawingDefaultColorId(highlightColors);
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
      takeOpenedEntity,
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
  });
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
  } = state;
  const pdfToolbarLogic = logic.plugins.pdfToolbar;
  const {
    pdfZoomPercent,
    isPdfDrawingActive,
    isPdfManualImageActive,
    pdfDrawingColorId,
    pdfColorSelectionError,
    isPdfDialogOpen,
    pdfToolbarControls,
  } = useLogicState(pdfToolbarLogic);
  const {
    setDocumentRenderCycle,
    setSelectedLocalFile,
    setIsViewerSidebarResizing,
  } = logic;
  const viewerNotesSource = logic.getViewerNotesSource(
    { viewerPublicToken, viewerPublicNoteId, viewerSharedResourceId },
    state,
  );
  const viewerNotesSourceContextKey = viewerNotesSource.key;
  const { localFileInputRef, viewerLayoutRef, documentSurfaceRef } = logic;
  const documentType = resolution?.resolvedDocument.entity.type ?? null;
  const mobileYoutubeReader =
    isMobilePhone &&
    (documentType === "youtube" || documentType === "youtubeShorts");
  const DocumentRenderer = resolution?.backend.DocumentRenderer;
  const isPdfDocument = documentType === "pdf";
  const isTwitterDocument = documentType === "twitter";
  const routeContentEntity =
    backendContentEntity ??
    (contentId == null ? null : (contentEntities?.[contentId] ?? null));
  const currentMetadataContentEntity = resolveCurrentContentEntity({
    currentContentEntity: currentViewerContentEntityKey,
    contentEntities,
  });
  const isPdfViewerIntent =
    isPdfDocument ||
    routeContentEntity?.type === "pdf" ||
    /\.pdf(?:[?#].*)?$/i.test(url ?? "");
  const currentViewerContentEntityId = currentViewerContentEntityKey ?? null;
  const resolvedViewerContentEntityId =
    resolution?.resolvedDocument.entity.id ?? null;
  const isWaitingForSummaryYoutubeHydration =
    toolMode === "summary" &&
    isUnsavedYoutubeViewerEntity(resolution?.resolvedDocument.entity);
  const hasResolvedDesktopSidebarEntity =
    loadState === "success" &&
    resolution?.resolvedDocument.entity != null &&
    !isWaitingForSummaryYoutubeHydration;
  const viewerMetadataEntities = [
    resolution?.resolvedDocument.entity,
    routeContentEntity,
    currentMetadataContentEntity,
  ];
  const documentTitle = getFirstDocumentTitle(viewerMetadataEntities);
  const selectedPdfDrawingColor =
    highlightColorOptions.find(
      (color) => Number(color.id) === pdfDrawingColorId,
    ) ??
    highlightColorOptions.find(
      (color) => Number(color.id) === defaultPdfDrawingColorId,
    ) ??
    highlightColorOptions[0];
  const selectedPdfActionColorValue =
    selectedPdfDrawingColor?.value ?? DEFAULT_HIGHLIGHT_COLORS[1].value;
  const pdfEditToolConfigs = [...PDF_EDIT_TEXT_TOOLS, ...PDF_EDIT_SHAPE_TOOLS];
  const activePdfAnnotationTool = [
    ...(pdfToolbarControls?.annotationTools ?? []),
    ...(pdfToolbarControls?.shapeTools ?? []),
  ].find((tool) => tool.active);
  const activePdfAnnotationToolId = activePdfAnnotationTool?.id;
  const activePdfEditTool =
    pdfEditToolConfigs.find(
      (toolConfig) => toolConfig.id === activePdfAnnotationToolId,
    ) ?? null;
  const pdfNavigationLocked =
    isPdfDocument && isTouchDevice && activePdfEditTool != null;
  const pdfAnnotationEditorMode: "none" | "ink" | "stamp" = isPdfDrawingActive
    ? "ink"
    : isPdfManualImageActive
      ? "stamp"
      : "none";
  const currentViewerSelectorCount =
    currentViewerContentEntityId == null
      ? 0
      : getContentEntityReferenceIds(
          referencesByContentEntityId?.[currentViewerContentEntityId]
            ?.contentEntityIds,
        ).reduce((count, entityId) => {
          const entity = contentEntities[entityId];
          return entity?.type === "selector" ? count + 1 : count;
        }, 0);
  const deepLinkedSelector = selectorId
    ? contentEntities?.[selectorId]
    : undefined;
  const deepLinkedSelectorReady = isSelectorEntity(deepLinkedSelector);

  const handleOriginalPdfDownload = () => logic.downloadOriginalPdfFromViewer();
  const {
    setPdfToolbarControls,
    openPdfAnnotationStyleMenu,
    applyPdfToolbarColorSelection,
  } = pdfToolbarLogic;
  const sourceUrl = resolution?.resolvedDocument.sourceUrl;
  const originalUrl =
    !isPdfDocument && !isTwitterDocument && canOpenOriginalSourceUrl(sourceUrl)
      ? sourceUrl
      : undefined;
  const handleHeaderBack = () =>
    logic.goBackFromHeader(isTwitterDocument, isMobilePhone);
  const viewerNotesContentEntityId =
    currentViewerContentEntityId ?? resolvedViewerContentEntityId;
  const phoneShellAdapter = buildViewerPhoneShellAdapter({
    isMobilePhone,
    isPdfDocument,
    isTwitterDocument,
    isPdfViewerIntent,
    mobileYoutubeReader,
    resolution,
    pdfToolbarLogic,
    pdfToolbarControls,
    pdfNavigationLocked,
    pdfDrawingColorId,
    pdfColorSelectionError,
    isPdfDialogOpen,
    isTouchDevice,
    highlightColorOptions,
    selectedPdfDrawingColor,
    documentTitle,
    viewerNotesContentEntityId,
    viewerNotesSource,
    logic,
    handleHeaderBack,
    handleOriginalPdfDownload,
  });

  const hasDocumentRendered = documentRenderCycle > 0;
  // Keep the loading overlay until the PDF renderer reports a ready tile,
  // a document error, or initial layout with no tiling. If tiling is
  // available, the renderer also reports after a timeout from initial layout.
  const showDocumentLoadingOverlay =
    loadState === "pristine" ||
    loadState === "running" ||
    (loadState === "success" && isPdfDocument && !hasDocumentRendered);

  useViewerDocumentEffects({
    logic,
    context,
    documentType,
    documentTitle,
    isPdfDocument,
    hasDocumentRendered,
    documentRenderCycle,
    selectorId,
    deepLinkedSelectorReady,
    currentViewerContentEntityId,
    currentViewerSelectorCount,
  });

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
            aria-label={isTwitterDocument ? "Back to Twitter" : "Back"}
            onClick={handleHeaderBack}
          >
            <ChevronLeftIcon />
          </GlassButton>
        )}
        <main
          ref={documentSurfaceRef}
          className={cn(
            "relative min-w-0 h-full overflow-hidden overscroll-contain p-0",
          )}
          style={{
            contain: isPdfDocument ? "none" : "layout paint style",
          }}
        >
          {loadState === "error" ? (
            <Empty className="min-h-60">
              {loadError ?? "Failed to load document"}
              {fileRequest ? (
                <>
                  <input
                    type="file"
                    accept={fileRequest.accept}
                    onChange={(event) => {
                      const file = event.target.files?.[0] ?? null;
                      setSelectedLocalFile(file);
                    }}
                    ref={localFileInputRef}
                    className={cn("hidden")}
                  />
                  <Button
                    variant="secondary"
                    size="default"
                    onClick={() => localFileInputRef.current?.click()}
                    type="button"
                  >
                    {fileRequest.buttonLabel}
                  </Button>
                </>
              ) : null}
            </Empty>
          ) : null}
          {loadState === "success" && resolution != null && DocumentRenderer ? (
            <DocumentRenderer
              key={getDocumentRendererKey(resolution)}
              context={context}
              pageBridgeRuntime={pageBridgeRuntime}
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
                    pdfNavigationLocked={pdfNavigationLocked}
                    isTouchDevice={isTouchDevice}
                    activePdfEditTool={activePdfEditTool}
                    highlightColorOptions={highlightColorOptions}
                    selectedPdfDrawingColor={selectedPdfDrawingColor}
                    selectedPdfActionColorValue={selectedPdfActionColorValue}
                    downloading={pdfDownloadState === "running"}
                    handleOriginalPdfDownload={handleOriginalPdfDownload}
                  />
                ) : undefined
              }
              pdfZoomPercent={
                isPdfDocument ? (pdfZoomPercent ?? undefined) : undefined
              }
              pdfAnnotationEditorMode={
                isPdfDocument ? pdfAnnotationEditorMode : undefined
              }
              pdfAnnotationColorId={
                isPdfDocument ? pdfDrawingColorId : undefined
              }
              pdfAnnotationColor={
                isPdfDocument ? selectedPdfActionColorValue : undefined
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
                isPdfDocument ? pdfToolbarLogic.setPdfDialogOpen : undefined
              }
              pdfNavigationLocked={
                isPdfDocument ? pdfNavigationLocked : undefined
              }
              onDocumentRendered={() =>
                setDocumentRenderCycle((current) => current + 1)
              }
              onPdfToolbarControlsChanged={setPdfToolbarControls}
              onPdfAnnotationStyleMenuRequested={openPdfAnnotationStyleMenu}
            />
          ) : null}
          {showDocumentLoadingOverlay ? (
            <div
              role="status"
              aria-label="Loading document"
              className={cn(
                "absolute inset-0 z-2 grid place-items-center w-full min-w-full h-full min-h-full bg-card",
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
                "absolute inset-0 z-3 cursor-ew-resize bg-transparent",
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
  );
};
