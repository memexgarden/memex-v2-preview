import {
  type AnnotationCapability,
  type DocumentManagerCapability,
  type HistoryCapability,
  PDFViewer,
  type PDFViewerConfig,
  type PluginRegistry,
  type RenderCapability,
  type ScrollCapability,
  type SearchCapability,
  type SelectionCapability,
  type SpreadCapability,
  type UICapability,
  type ViewportCapability,
  type ZoomCapability,
} from "@embedpdf/react-pdf-viewer";
import { type FC, useEffect } from "react";
import { useLogic } from "@/features/core/logic/use-logic";
import { MessagePanel } from "@/features/core/ui/registry/message-panel/message-panel";
import { ConfirmationDialog } from "@/features/core/ui/components/confirmation-dialog";
import { cn } from "@/features/core/ui/coss/lib/utils";
import {
  PdfDocumentRendererLogic,
  type PdfRendererViewerActions,
} from "./pdf-document-renderer-logic";
import { publishEmbedPdfToolbarControls } from "../utils/embedpdf-toolbar-controls";
import {
  closeEmbedPdfNativeMenuBarForDocument,
  hideEmbedPdfNativeMenuBar,
  liftEmbedPdfPageControls,
  shouldShowEmbedPdfNativeMenuBar,
} from "../utils/embedpdf-viewer-chrome";
import {
  registerViewerAnnotationIntegration,
  unregisterViewerAnnotationIntegration,
} from "@/features/core/utils/viewer-annotation-integration";
import { createEmbedPdfViewerAnnotationIntegration } from "../utils/embedpdf-selector-rendering";
import { createPdfDocumentPagePart } from "../utils/page-part";
import {
  getEmbedPdfActiveDocumentId,
  getEmbedPdfCapability,
} from "../utils/embedpdf-capabilities";
import { anchorAndScrollEmbedPdfToSelector } from "../utils/embedpdf-selector-scroll";
import {
  PDF_HIDDEN_ANNOTATION_UI_COMMAND_IDS,
  removeEmbedPdfUiCommands,
} from "../utils/embedpdf-ui-commands";
import { configureEmbedPdfNativeSelectionMenus } from "../utils/embedpdf-selection-menus";
import { trackEmbedPdfTextSelection } from "../utils/embedpdf-text-selection";
import { getEmbedPdfViewportElement } from "../utils/embedpdf-client-rects";
import { setupEmbedPdfLinkClickNavigation } from "../utils/embedpdf-link-navigation";
import {
  applyEmbedPdfZoomPercent,
  setupEmbedPdfPinchZoomGestures,
} from "../utils/embedpdf-zoom";
import { syncEmbedPdfAnnotationSelection } from "../utils/embedpdf-annotation-selection";
import { subscribeToEmbedPdfToolbarState } from "../utils/embedpdf-toolbar-state";
import type {
  PdfDocumentRendererProps,
  PendingEmbedPdfNativeTextSelectionAction,
} from "../utils/pdf-renderer-types";
import { deleteSelectorOfDeletedEmbedPdfAnnotation } from "../utils/embedpdf-annotation-deletion";
import { saveSelectorOfEmbedPdfAnnotationEvent } from "../utils/embedpdf-annotation-event-save";
import { trackEmbedPdfDocumentRendered } from "../utils/embedpdf-document-rendered";
import {
  applyEmbedPdfAnnotationColorDefaults,
  applyEmbedPdfAnnotationEditorState,
  getEmbedPdfAnnotationToolId,
} from "../utils/embedpdf-annotation-tools";
import { handlePdfKeyDown } from "../utils/embedpdf-keyboard-actions";
import { handlePdfViewerEvent } from "../utils/embedpdf-viewer-events";
import {
  lockPdfDrawingScrollContainer,
  unlockPdfDrawingScrollContainer,
} from "../utils/pdf-drawing-scroll-lock";
import { createEmbedPdfViewerConfig } from "../utils/embedpdf-viewer-config";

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
  } = rendererLogic.inputs;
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
  } = rendererLogic;
  const publishPdfToolbarControls = () =>
    publishEmbedPdfToolbarControls({
      context: rendererLogic.inputs.context,
      onPdfToolbarControlsChanged:
        rendererLogic.inputs.onPdfToolbarControlsChanged,
      registryRef,
      nativeAnnotationSavePromisesRef,
      pendingAnnotationAppearancePatchesRef,
    });
  const showEmbedPdfNativeMenuBar = shouldShowEmbedPdfNativeMenuBar();
  embedPdfTextSelectionCleanupRef.current?.();
  embedPdfDocumentCleanupRef.current?.();
  if (embedPdfAnnotationIntegrationRef.current) {
    unregisterViewerAnnotationIntegration(
      embedPdfAnnotationIntegrationRef.current,
    );
  }
  annotationLoadedDocumentIdsRef.current.clear();
  const embedPdfAnnotationIntegration =
    createEmbedPdfViewerAnnotationIntegration({
      getRegistry: () => registryRef.current,
      isAnnotationReady: (documentId) =>
        annotationLoadedDocumentIdsRef.current.has(documentId),
    });
  rendererLogic.setEmbedPdfAnnotationIntegration(embedPdfAnnotationIntegration);
  registerViewerAnnotationIntegration(embedPdfAnnotationIntegration);
  const embedPdfDocumentPagePart = createPdfDocumentPagePart({
    getEngine: () => registryRef.current?.getEngine() ?? null,
    getActiveDocument: () => {
      const activeDocumentManager =
        getEmbedPdfCapability<DocumentManagerCapability>(
          registryRef.current,
          "document-manager",
        );
      const activeDocumentId = getEmbedPdfActiveDocumentId({
        documentManager: activeDocumentManager,
      });
      return activeDocumentId
        ? (activeDocumentManager?.getDocument(activeDocumentId) ?? null)
        : null;
    },
    anchorAndScrollToSelector: (contentId) =>
      anchorAndScrollEmbedPdfToSelector({
        context: rendererLogic.inputs.context,
        registryRef,
        annotationLoadedDocumentIdsRef,
        contentId,
        signal: rendererLogic.startScrollRequest(),
      }),
  });
  rendererLogic.setEmbedPdfDocumentPagePart(embedPdfDocumentPagePart);
  removeEmbedPdfUiCommands(registry, PDF_HIDDEN_ANNOTATION_UI_COMMAND_IDS);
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
    getShiftKeyDown: () => shiftKeyDownRef.current,
  });
  rendererLogic.setEmbedPdfTextSelectionCleanup(
    trackEmbedPdfTextSelection({
      registry,
      services: context.services,
      activeSelectionRef: activePdfTextSelectionRef,
      onSelectionDataChanged: (selection) => {
        rendererLogic.setLatestPdfTextSelection(selection);
      },
    }),
  );
  const documentManager = getEmbedPdfCapability<DocumentManagerCapability>(
    registry,
    "document-manager",
  );
  const annotation = getEmbedPdfCapability<AnnotationCapability>(
    registry,
    "annotation",
  );
  const render = getEmbedPdfCapability<RenderCapability>(registry, "render");
  const selection = getEmbedPdfCapability<SelectionCapability>(
    registry,
    "selection",
  );
  const scroll = getEmbedPdfCapability<ScrollCapability>(registry, "scroll");
  const viewport = getEmbedPdfCapability<ViewportCapability>(
    registry,
    "viewport",
  );
  const zoom = getEmbedPdfCapability<ZoomCapability>(registry, "zoom");
  const search = getEmbedPdfCapability<SearchCapability>(registry, "search");
  const spread = getEmbedPdfCapability<SpreadCapability>(registry, "spread");
  const ui = getEmbedPdfCapability<UICapability>(registry, "ui");
  const history = getEmbedPdfCapability<HistoryCapability>(registry, "history");
  if (!showEmbedPdfNativeMenuBar) {
    hideEmbedPdfNativeMenuBar(registry);
  }
  if (pdfPageControlsBottomInset) {
    liftEmbedPdfPageControls(registry, pdfPageControlsBottomInset);
  }
  const openDocuments = documentManager?.getOpenDocuments() ?? [];
  for (const documentState of openDocuments) {
    if (documentState.status === "loaded") {
      annotationLoadedDocumentIdsRef.current.add(documentState.id);
    }
  }
  const cleanups: Array<() => void> = [];
  const container = containerRef.current;
  const embedPdfViewportElement = container
    ? getEmbedPdfViewportElement(container)
    : null;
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
    );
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
    );
  }
  const documentOpenedCleanup = documentManager?.onDocumentOpened(
    (documentState) => {
      if (!showEmbedPdfNativeMenuBar) {
        closeEmbedPdfNativeMenuBarForDocument({
          documentId: documentState.id,
          ui,
        });
      }
      if (documentState.status === "loaded") {
        annotationLoadedDocumentIdsRef.current.add(documentState.id);
      } else {
        annotationLoadedDocumentIdsRef.current.delete(documentState.id);
      }
      context.events.emitDetached({
        type: "rerenderHighlights",
      });
      publishPdfToolbarControls();
    },
  );
  if (documentOpenedCleanup) {
    cleanups.push(documentOpenedCleanup);
  }
  const annotationToolCleanup = annotation?.onActiveToolChange(() => {
    publishPdfToolbarControls();
  });
  if (annotationToolCleanup) {
    cleanups.push(annotationToolCleanup);
  }
  const annotationStateCleanup = annotation?.onStateChange((event) => {
    publishPdfToolbarControls();

    syncEmbedPdfAnnotationSelection({
      event,
      annotation,
      documentManager,
      context,
      pendingPdfImageSelectionsRef,
      previousPdfSelectionKeyRef,
      focusedPdfSelectorIdsRef,
      setPreviousPdfSelectionKey: (selectionKey) =>
        rendererLogic.setPreviousPdfSelectionKey(selectionKey),
      setFocusedPdfSelectorIds: (selectorIds) =>
        rendererLogic.setFocusedPdfSelectorIds(selectorIds),
    });
  });
  if (annotationStateCleanup) {
    cleanups.push(annotationStateCleanup);
  }
  cleanups.push(
    ...subscribeToEmbedPdfToolbarState({
      zoom,
      search,
      spread,
      scroll,
      history,
      documentManager,
      ui,
      onToolbarStateChanged: publishPdfToolbarControls,
    }),
  );
  const finalizedNativeSelectionActions =
    new WeakSet<PendingEmbedPdfNativeTextSelectionAction>();
  const annotationLoadedCleanup = annotation?.onAnnotationEvent((event) => {
    if (event.type !== "loaded") {
      if (event.type === "delete") {
        deleteSelectorOfDeletedEmbedPdfAnnotation({
          annotation: event.annotation,
          context,
          pendingEmbedPdfTextMarkupRecolorsRef,
          pendingEmbedPdfSelectorDeletesRef,
        });
        return;
      }
      saveSelectorOfEmbedPdfAnnotationEvent({
        event,
        annotation,
        selection,
        render,
        scroll,
        viewport,
        containerRef,
        context,
        resolvedDocument,
        pdfConfirmTextMarkupAnnotations,
        finalizedNativeSelectionActions,
        nativeAnnotationSaveIdsRef,
        nativeAnnotationSavePromisesRef,
        pendingAnnotationAppearancePatchesRef,
        latestPdfTextSelectionRef,
        pendingPdfImageSelectionsRef,
        pendingNativePdfTextSelectionActionRef,
        clearPendingNativePdfTextSelectionAction: () =>
          rendererLogic.clearPendingNativePdfTextSelectionAction(),
      });
      return;
    }
    annotationLoadedDocumentIdsRef.current.add(event.documentId);
    context.events.emitDetached({
      type: "rerenderHighlights",
    });
  });
  if (annotationLoadedCleanup) {
    cleanups.push(annotationLoadedCleanup);
  }
  const documentRendered = trackEmbedPdfDocumentRendered({
    registry,
    scroll,
    documentManager,
    onRendered: () =>
      rendererLogic.scheduleDocumentRendered(registry, onDocumentRendered),
  });
  cleanups.push(...documentRendered.cleanups);
  // The host hides what floats over the viewer while EmbedPDF shows a dialog.
  const modalChangedCleanup = ui?.onModalChanged(({ isOpen }) => {
    rendererLogic.inputs.onPdfDialogOpenChange?.(isOpen);
  });
  if (modalChangedCleanup) {
    cleanups.push(modalChangedCleanup);
  }
  rendererLogic.setEmbedPdfDocumentCleanup(
    cleanups.length > 0
      ? () => {
          for (const cleanup of cleanups) {
            cleanup();
          }
        }
      : null,
  );
  context.events.emitDetached({
    type: "rerenderHighlights",
  });
  applyEmbedPdfZoomPercent(registry, pdfZoomPercent);
  applyEmbedPdfAnnotationEditorState({
    registry,
    mode: pdfAnnotationEditorMode,
    color: pdfAnnotationColor,
  });
  publishPdfToolbarControls();
  if (!scroll) {
    documentRendered.reportDocumentRendered();
  }
}

const PDF_RENDERER_VIEWER_ACTIONS: PdfRendererViewerActions = {
  handleReady: handleEmbedPdfReady,
  handleKeyDown: (rendererLogic, event) =>
    handlePdfKeyDown({
      context: rendererLogic.inputs.context,
      registryRef: rendererLogic.registryRef,
      pendingPdfImageSelectionsRef: rendererLogic.pendingPdfImageSelectionsRef,
      event,
    }),
  handleViewerEvent: (rendererLogic, event) =>
    handlePdfViewerEvent({
      context: rendererLogic.inputs.context,
      resolvedDocument: rendererLogic.inputs.resolvedDocument,
      registryRef: rendererLogic.registryRef,
      pendingEmbedPdfSelectorDeletesRef:
        rendererLogic.pendingEmbedPdfSelectorDeletesRef,
      pendingPdfImageSelectionsRef: rendererLogic.pendingPdfImageSelectionsRef,
      pendingEmbedPdfTextMarkupRecolorsRef:
        rendererLogic.pendingEmbedPdfTextMarkupRecolorsRef,
      event,
    }),
};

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
  });

  const { containerRef, registryRef } = rendererLogic;

  // Effect: EmbedPDF viewer (third-party widget) zoom, kept at the toolbar's zoom percent.
  useEffect(() => {
    applyEmbedPdfZoomPercent(registryRef.current, pdfZoomPercent);
  }, [registryRef, pdfZoomPercent]);
  // Effect: scroll lock on the EmbedPDF viewport DOM node while a drawing tool locks navigation.
  useEffect(() => {
    const container = containerRef.current;
    if (!container || pdfNavigationLocked !== true) {
      return;
    }

    const lock = lockPdfDrawingScrollContainer(
      getEmbedPdfViewportElement(container),
    );
    return () => unlockPdfDrawingScrollContainer(lock);
  }, [containerRef, pdfNavigationLocked]);
  // Effect: EmbedPDF viewer (third-party widget) annotation color defaults, kept at the toolbar's choice without clearing the active tool.
  useEffect(() => {
    applyEmbedPdfAnnotationColorDefaults(
      registryRef.current,
      pdfAnnotationColor,
    );
  }, [registryRef, pdfAnnotationColor]);
  // Effect: EmbedPDF viewer (third-party widget) legacy annotation editor mode, kept at the toolbar's choice.
  useEffect(() => {
    const annotation = getEmbedPdfCapability<AnnotationCapability>(
      registryRef.current,
      "annotation",
    );
    annotation?.setActiveTool(
      getEmbedPdfAnnotationToolId(pdfAnnotationEditorMode),
    );
  }, [registryRef, pdfAnnotationEditorMode]);

  const url = rendererState.pdfObjectUrl;
  const config: PDFViewerConfig | null = url
    ? createEmbedPdfViewerConfig(url)
    : null;

  if (!config) {
    return (
      <>
        {rendererState.loadDocumentState === "error" ? (
          <MessagePanel
            title="Failed to load PDF"
            subtitle={rendererState.loadDocumentError}
          />
        ) : null}
        <ConfirmationDialog logic={rendererLogic.plugins.confirmation} />
      </>
    );
  }

  return (
    <>
      {
        <div
          data-pdf-canvas-container=""
          ref={containerRef}
          className={cn(
            "absolute inset-0 min-w-full w-full overflow-hidden",
            pdfViewportTopInset == null && "h-full min-h-full",
          )}
          style={
            pdfViewportTopInset != null
              ? { top: pdfViewportTopInset }
              : undefined
          }
        >
          <PDFViewer
            config={config}
            style={{ height: "100%", width: "100%" }}
            onReady={(registry) =>
              rendererLogic.handleEmbedPdfReady(registry, url)
            }
          />
        </div>
      }
      {pdfDesktopToolbar}
      <ConfirmationDialog logic={rendererLogic.plugins.confirmation} />
    </>
  );
};
