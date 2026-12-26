import { trackAccount } from "@/features/core/utils/track-account";
import { MatchFlag, type PdfEngineError } from "@embedpdf/models";
import {
  type AnnotationCapability,
  type DocumentManagerCapability,
  type FullscreenCapability,
  type HistoryCapability,
  type PluginRegistry,
  type PrintCapability,
  type ScrollCapability,
  ScrollStrategy,
  type SearchCapability,
  type SpreadCapability,
  SpreadMode,
  type ThumbnailCapability,
  type UICapability,
  type ZoomCapability,
  type ZoomLevel,
} from "@embedpdf/react-pdf-viewer";
import type { CaptureCapability } from "@embedpdf/plugin-capture";
import type {
  PdfDocumentRendererProps,
  PdfRendererContext,
  PdfRendererRef,
  PendingEmbedPdfAnnotationAppearancePatch,
  PersistedEmbedPdfSelector,
} from "./pdf-renderer-types";
import type { PdfToolbarControls } from "../types";
import {
  getEmbedPdfActiveDocumentId,
  getEmbedPdfCapability,
} from "./embedpdf-capabilities";
import {
  applyEmbedPdfAnnotationColorDefaults,
  getAnnotationToolbarTool,
  PDF_ANNOTATION_TOOL_IDS,
  PDF_SHAPE_TOOL_IDS,
} from "./embedpdf-annotation-tools";
import { reportPdfViewerError } from "./pdf-viewer-error-report";
import { isLoggedDefect } from "@/features/core/utils/selector-write-order";
import {
  getPdfTextMarkupType,
  isTextMarkupAnnotation,
} from "./embedpdf-annotation-kinds";
import { updateSelectedEmbedPdfTextMarkupStyle } from "./embedpdf-annotation-updates";
import { persistSelectedEmbedPdfAnnotationAppearance } from "./embedpdf-annotation-appearance-save";
import { buildEmbedPdfAnnotationColorPatch } from "./embedpdf-annotation-appearance";

const PDF_ANNOTATION_HISTORY_TOPIC = "annotations";

// The part of the scroll plugin's state read here. `@embedpdf/react-pdf-viewer`
// does not export the type.
interface ScrollState {
  defaultStrategy: ScrollStrategy;
  documents: Record<string, { strategy: ScrollStrategy } | undefined>;
}

function getEmbedPdfSearchFlagState(flags: MatchFlag[]): {
  matchCase: boolean;
  wholeWord: boolean;
  consecutive: boolean;
} {
  return {
    matchCase: flags.includes(MatchFlag.MatchCase),
    wholeWord: flags.includes(MatchFlag.MatchWholeWord),
    consecutive: flags.includes(MatchFlag.MatchConsecutive),
  };
}

function buildEmbedPdfSearchFlags(flags: {
  matchCase: boolean;
  wholeWord: boolean;
  consecutive: boolean;
}): MatchFlag[] {
  return [
    ...(flags.matchCase ? [MatchFlag.MatchCase] : []),
    ...(flags.wholeWord ? [MatchFlag.MatchWholeWord] : []),
    ...(flags.consecutive ? [MatchFlag.MatchConsecutive] : []),
  ];
}

function createPdfToolbarControls(params: {
  registry: PluginRegistry | null;
  documentId: string;
  context: Pick<
    PdfRendererContext,
    "bgModules" | "events" | "globalLogic" | "services"
  >;
  nativeAnnotationSavePromisesRef: PdfRendererRef<
    Map<string, Promise<PersistedEmbedPdfSelector | null>>
  >;
  pendingAnnotationAppearancePatchesRef: PdfRendererRef<
    Map<string, PendingEmbedPdfAnnotationAppearancePatch>
  >;
}): PdfToolbarControls | null {
  const annotation = getEmbedPdfCapability<AnnotationCapability>(
    params.registry,
    "annotation",
  );
  const zoom = getEmbedPdfCapability<ZoomCapability>(params.registry, "zoom");
  const search = getEmbedPdfCapability<SearchCapability>(
    params.registry,
    "search",
  );
  const spread = getEmbedPdfCapability<SpreadCapability>(
    params.registry,
    "spread",
  );
  const scroll = getEmbedPdfCapability<ScrollCapability>(
    params.registry,
    "scroll",
  );
  const ui = getEmbedPdfCapability<UICapability>(params.registry, "ui");
  const documentManager = getEmbedPdfCapability<DocumentManagerCapability>(
    params.registry,
    "document-manager",
  );
  const print = getEmbedPdfCapability<PrintCapability>(
    params.registry,
    "print",
  );
  const fullscreen = getEmbedPdfCapability<FullscreenCapability>(
    params.registry,
    "fullscreen",
  );
  const history = getEmbedPdfCapability<HistoryCapability>(
    params.registry,
    "history",
  );
  const capture = getEmbedPdfCapability<CaptureCapability>(
    params.registry,
    "capture",
  );

  if (
    !params.registry ||
    !annotation ||
    !zoom ||
    !search ||
    !spread ||
    !scroll
  ) {
    return null;
  }

  const annotationTools = PDF_ANNOTATION_TOOL_IDS.flatMap((toolId) => {
    const tool = getAnnotationToolbarTool({
      annotation,
      documentId: params.documentId,
      toolId,
    });
    return tool ? [tool] : [];
  });
  const shapeTools = PDF_SHAPE_TOOL_IDS.flatMap((toolId) => {
    const tool = getAnnotationToolbarTool({
      annotation,
      documentId: params.documentId,
      toolId,
    });
    return tool ? [tool] : [];
  });
  const zoomState = zoom.forDocument(params.documentId).getState();
  const searchState = search.forDocument(params.documentId).getState();
  const searchFlags = getEmbedPdfSearchFlagState(searchState.flags);
  const scrollState = params.registry.getStore().getState().plugins.scroll as
    ScrollState | undefined;
  const reportSearchError = (failure: PdfEngineError) => {
    if (failure.type === "abort") {
      return;
    }
    reportPdfViewerError({
      context: params.context,
      error: new Error(failure.reason.message),
      operation: "pdf-viewer:search-document",
      message: "Failed to search the PDF",
    });
  };
  const historyScope = history?.forDocument(params.documentId);
  const selectedTextMarkupAnnotations = annotation
    .forDocument(params.documentId)
    .getSelectedAnnotations()
    .map((trackedAnnotation) => trackedAnnotation.object)
    .filter(isTextMarkupAnnotation);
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
        .getSpreadMode() as PdfToolbarControls["pageSettings"]["spreadMode"],
      scrollStrategy:
        scrollState?.documents[params.documentId]?.strategy ??
        scrollState?.defaultStrategy ??
        ScrollStrategy.Vertical,
    },
    history: {
      canUndo: historyScope?.canUndo(PDF_ANNOTATION_HISTORY_TOPIC) ?? false,
      canRedo: historyScope?.canRedo(PDF_ANNOTATION_HISTORY_TOPIC) ?? false,
    },
    setAnnotationTool: (toolId) => {
      annotation.forDocument(params.documentId).setActiveTool(toolId);
    },
    setSelectedTextMarkupStyle: (style) => {
      const scope = annotation.forDocument(params.documentId);
      const selectedAnnotations = scope
        .getSelectedAnnotations()
        .map((trackedAnnotation) => trackedAnnotation.object)
        .filter(isTextMarkupAnnotation);
      const didUpdate = updateSelectedEmbedPdfTextMarkupStyle({
        annotation: scope,
        style,
      });
      if (didUpdate) {
        const isSameAccount = trackAccount(
          () => params.context.globalLogic.state,
        );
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
          if (!isLoggedDefect(error)) {
            params.context.services.logger.error(
              "Failed to update PDF annotation style",
              { error },
            );
          }
          reportPdfViewerError({
            context: params.context,
            error,
            operation: "pdf-viewer:update-annotation-style",
            message: "Failed to update PDF annotation style",
            isSameAccount,
          });
        });
      }
      return didUpdate;
    },
    requestZoom: (value) => {
      zoom.forDocument(params.documentId).requestZoom(value as ZoomLevel);
    },
    zoomIn: () => {
      zoom.forDocument(params.documentId).zoomIn();
    },
    zoomOut: () => {
      zoom.forDocument(params.documentId).zoomOut();
    },
    undo: () => {
      historyScope?.undo(PDF_ANNOTATION_HISTORY_TOPIC);
    },
    redo: () => {
      historyScope?.redo(PDF_ANNOTATION_HISTORY_TOPIC);
    },
    searchDocument: (query) => {
      const scope = search.forDocument(params.documentId);
      const normalizedQuery = query.trim();
      if (!normalizedQuery) {
        scope.stopSearch();
        return;
      }
      scope.startSearch();
      scope
        .searchAllPages(normalizedQuery)
        .wait(() => undefined, reportSearchError);
    },
    nextSearchResult: () => {
      search.forDocument(params.documentId).nextResult();
    },
    previousSearchResult: () => {
      search.forDocument(params.documentId).previousResult();
    },
    setSearchShowAllResults: (showAllResults) => {
      search.forDocument(params.documentId).setShowAllResults(showAllResults);
    },
    setSearchFlags: (flags) => {
      search
        .forDocument(params.documentId)
        .setFlags(buildEmbedPdfSearchFlags(flags));
      const query = search.forDocument(params.documentId).getState().query;
      if (query.trim()) {
        search
          .forDocument(params.documentId)
          .searchAllPages(query)
          .wait(() => undefined, reportSearchError);
      }
    },
    setSpreadMode: (mode) => {
      spread.forDocument(params.documentId).setSpreadMode(mode as SpreadMode);
    },
    setScrollStrategy: (strategy) => {
      scroll
        .forDocument(params.documentId)
        .setScrollStrategy(strategy as ScrollStrategy);
    },
    setAnnotationColor: (color) => {
      applyEmbedPdfAnnotationColorDefaults(params.registry, color);
      const scope = annotation.forDocument(params.documentId);
      const selectedAnnotations = scope.getSelectedAnnotations();
      if (selectedAnnotations.length === 0) {
        return;
      }
      const selectedAnnotationObjects = selectedAnnotations.map(
        (trackedAnnotation) => trackedAnnotation.object,
      );
      scope.updateAnnotations(
        selectedAnnotationObjects.map((annotation) => ({
          pageIndex: annotation.pageIndex,
          id: annotation.id,
          patch: buildEmbedPdfAnnotationColorPatch(annotation, color),
        })),
      );
      const isSameAccount = trackAccount(
        () => params.context.globalLogic.state,
      );
      void persistSelectedEmbedPdfAnnotationAppearance({
        annotations: selectedAnnotationObjects,
        annotationScope: scope,
        documentId: params.documentId,
        context: params.context,
        nativeAnnotationSavePromisesRef: params.nativeAnnotationSavePromisesRef,
        pendingAnnotationAppearancePatchesRef:
          params.pendingAnnotationAppearancePatchesRef,
        patch: { color },
      }).catch((error) => {
        if (!isLoggedDefect(error)) {
          params.context.services.logger.error(
            "Failed to update PDF annotation color",
            { error },
          );
        }
        reportPdfViewerError({
          context: params.context,
          error,
          operation: "pdf-viewer:update-annotation-color",
          message: "Failed to update PDF annotation color",
          isSameAccount,
        });
      });
    },
    toggleChapters: () => {
      const uiScope = ui?.forDocument(params.documentId);
      if (!uiScope) {
        return;
      }
      const activeSidebar = uiScope.getActiveSidebar("left", "main");
      const activeTab = uiScope.getSidebarTab("sidebar-panel");
      const nextTab =
        activeSidebar === "sidebar-panel" && activeTab === "outline"
          ? "thumbnails"
          : "outline";
      const willOpen = !uiScope.isSidebarOpen("left", "main", "sidebar-panel");
      uiScope.toggleSidebar("left", "main", "sidebar-panel", nextTab);
      if (willOpen && nextTab === "thumbnails") {
        getEmbedPdfCapability<ThumbnailCapability>(params.registry, "thumbnail")
          ?.forDocument(params.documentId)
          .updateWindow(0, 600);
      }
    },
    toggleSearchPanel: () => {
      ui?.forDocument(params.documentId).toggleSidebar(
        "right",
        "main",
        "search-panel",
      );
    },
    openFileDialog: () => {
      documentManager?.openFileDialog({ autoActivate: true });
      return documentManager != null;
    },
    closeDocument: () => {
      documentManager?.closeDocument(params.documentId);
      return documentManager != null;
    },
    openPrintDialog: () => {
      const uiScope = ui?.forDocument(params.documentId);
      if (uiScope) {
        uiScope.openModal("print-modal");
        return true;
      }
      print?.forDocument(params.documentId).print();
      return print != null;
    },
    openSecurityDialog: () => {
      const uiScope = ui?.forDocument(params.documentId);
      uiScope?.openModal("view-permissions-modal");
      return uiScope != null;
    },
    toggleScreenshotCapture: () => {
      capture?.forDocument(params.documentId).toggleMarqueeCapture();
      return capture != null;
    },
    toggleFullscreen: () => {
      fullscreen?.toggleFullscreen();
      return fullscreen != null;
    },
    getAnnotations: () =>
      annotation
        .forDocument(params.documentId)
        .getAnnotations()
        .map((trackedAnnotation) => trackedAnnotation.object),
  };
}

export function publishEmbedPdfToolbarControls(params: {
  context: Pick<
    PdfRendererContext,
    "bgModules" | "events" | "globalLogic" | "services"
  >;
  onPdfToolbarControlsChanged: PdfDocumentRendererProps["onPdfToolbarControlsChanged"];
  registryRef: PdfRendererRef<PluginRegistry | null>;
  nativeAnnotationSavePromisesRef: PdfRendererRef<
    Map<string, Promise<PersistedEmbedPdfSelector | null>>
  >;
  pendingAnnotationAppearancePatchesRef: PdfRendererRef<
    Map<string, PendingEmbedPdfAnnotationAppearancePatch>
  >;
}): void {
  const {
    context,
    onPdfToolbarControlsChanged,
    registryRef,
    nativeAnnotationSavePromisesRef,
    pendingAnnotationAppearancePatchesRef,
  } = params;
  const documentManager = getEmbedPdfCapability<DocumentManagerCapability>(
    registryRef.current,
    "document-manager",
  );
  const documentId = getEmbedPdfActiveDocumentId({ documentManager });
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
  );
}
