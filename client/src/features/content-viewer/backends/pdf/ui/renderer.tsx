import {
  type ContentEntity,
  type ContentEntityReference,
  filterContentEntityReferences,
} from "@app/common/features/page-interactions/types";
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
  type TilingCapability,
  type UICapability,
  type ViewportCapability,
  type ZoomCapability,
} from "@embedpdf/react-pdf-viewer";
import type { CommandsCapability } from "@embedpdf/plugin-commands";
import { type FC, useEffect } from "react";
import { useLogic } from "@/features/core/logic/use-logic";
import { MessagePanel } from "@/features/core/ui/registry/message-panel/message-panel";
import { ConfirmationDialog } from "@/features/core/ui/components/confirmation-dialog";
import { cn } from "@/features/core/ui/coss/lib/utils";
import type {
  EmbedPdfAnnotationSelectionReader,
  PdfDocumentRendererProps,
  PendingEmbedPdfNativeTextSelectionAction,
} from "../utils/pdf-renderer-types";
import {
  getMemexPdfSelectorTarget,
  getPdfAnnotationSelectorId,
  getSelectedMemexPdfSelectorIds,
} from "../utils/embedpdf-selector-ids";
import {
  getEmbedPdfActiveDocumentId,
  getEmbedPdfCapability,
} from "../utils/embedpdf-capabilities";
import {
  anchorAndScrollEmbedPdfToSelector,
  findEmbedPdfAnnotationForSelector,
} from "../utils/embedpdf-selector-scroll";
import {
  PdfDocumentRendererLogic,
  type PdfRendererViewerActions,
  type PdfViewerEvent,
} from "../renderer-logic";
import {
  dismissPendingEmbedPdfImageSelections,
  dismissPendingEmbedPdfImageSelectionsAfterNativeDeselection,
  updatePendingEmbedPdfImageSelection,
} from "../utils/embedpdf-pending-image-selections";
import { hasSelectedEmbedPdfAnnotations } from "../utils/embedpdf-selected-annotation";
import {
  deleteEmbedPdfSelectorAnnotations,
  syncFocusedEmbedPdfSelectorColors,
  updateEmbedPdfSelectorAnnotationsColor,
  updateSelectedEmbedPdfSelectorAnnotationsColor,
} from "../utils/embedpdf-annotation-updates";
import {
  cacheEmbedPdfSelectorReference,
  saveEmbedPdfPaintedAnnotationSelector,
  shouldConfirmEmbedPdfAnnotationBeforePersistence,
  shouldPersistEmbedPdfAnnotationEvent,
} from "../utils/embedpdf-selector-save";
import {
  applyEmbedPdfAnnotationAppearancePatch,
  buildEmbedPdfAnnotationColorPatch,
} from "../utils/embedpdf-annotation-appearance";
import { getHighlightColorValue } from "../utils/pdf-highlight-colors";
import {
  finalizeSavedEmbedPdfAnnotationSelector,
  openPdfImageSelectorReference,
  savePdfSelectorReferenceAnnotation,
} from "../utils/embedpdf-selector-reference";
import { reportPdfViewerError } from "../utils/pdf-viewer-error-report";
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
} from "../../../annotation-integration";
import { createEmbedPdfViewerAnnotationIntegration } from "../utils/embedpdf-selector-rendering";
import { createPdfDocumentPagePart } from "../page-part";
import {
  PDF_HIDDEN_ANNOTATION_UI_COMMAND_IDS,
  removeEmbedPdfUiCommands,
} from "../utils/embedpdf-ui-commands";
import { configureEmbedPdfNativeSelectionMenus } from "../utils/embedpdf-selection-menus";
import { trackEmbedPdfTextSelection } from "../utils/embedpdf-text-selection";
import {
  getEmbedPdfAnnotationClientRect,
  getEmbedPdfViewportElement,
} from "../utils/embedpdf-client-rects";
import { setupEmbedPdfLinkClickNavigation } from "../utils/embedpdf-link-navigation";
import {
  applyEmbedPdfZoomPercent,
  setupEmbedPdfPinchZoomGestures,
} from "../utils/embedpdf-zoom";
import { isTextMarkupAnnotation } from "../utils/embedpdf-annotation-kinds";
import {
  getEmbedPdfAnnotationTextFromActiveSelection,
  getEmbedPdfAnnotationTextFromDom,
  getEmbedPdfAnnotationTextFromSelectionData,
  getPdfAnnotationText,
} from "../utils/embedpdf-annotation-text";
import {
  applyEmbedPdfAnnotationColorDefaults,
  applyEmbedPdfAnnotationEditorState,
  getEmbedPdfAnnotationToolId,
} from "../utils/embedpdf-annotation-tools";
import {
  lockPdfDrawingScrollContainer,
  unlockPdfDrawingScrollContainer,
} from "../utils/pdf-drawing-scroll-lock";
import { createEmbedPdfViewerConfig } from "../utils/embedpdf-viewer-config";

const PDF_NATIVE_ANNOTATION_DELETE_COMMAND_IDS = {
  single: "annotation:delete-selected",
  multiple: "annotation:delete-all-selected",
} as const;

type PdfSelectorDeletionContext = {
  globalState: {
    contentEntities: Record<string, ContentEntity>;
  };
  globalLogic: {
    state: {
      contentEntities: Record<string, ContentEntity>;
      referencesByContentEntityId: Record<
        string,
        { contentEntityIds: ContentEntityReference[]; tagIds: string[] }
      >;
    };
    removeViewerSelectorFromCache(selectorId: string): void;
  };
  bgModules: {
    pageInteractions: {
      deleteSelector(params: { selectorContentId: string }): Promise<void>;
    };
  };
  events: {
    emitDetached(event: { type: "rerenderHighlights" }): void;
  };
};

function isEditableKeyboardEventTarget(event: KeyboardEvent): boolean {
  const path = event.composedPath();
  return path.some((node) => {
    if (!(node instanceof HTMLElement)) {
      return false;
    }

    const tagName = node.tagName.toLowerCase();
    return (
      tagName === "textarea" ||
      tagName === "select" ||
      tagName === "input" ||
      node.isContentEditable ||
      node.closest('[contenteditable="true"]') != null ||
      node.closest('[contenteditable=""]') != null ||
      node.closest(".memex-editor-wrapper") != null
    );
  });
}

function removePdfSelectorFromViewerState(params: {
  context: PdfSelectorDeletionContext;
  selectorId: string;
}): void {
  params.context.globalLogic.removeViewerSelectorFromCache(params.selectorId);
}

export async function deleteSelectedMemexPdfSelectors(params: {
  annotation: EmbedPdfAnnotationSelectionReader;
  documentId: string;
  context: PdfSelectorDeletionContext;
}): Promise<boolean> {
  const selectorIds = getSelectedMemexPdfSelectorIds({
    annotation: params.annotation,
    contentEntities: {
      ...params.context.globalLogic.state.contentEntities,
      ...params.context.globalLogic.state.contentEntities,
    },
  });
  if (selectorIds.length === 0) {
    return false;
  }

  const selectorIdSet = new Set(selectorIds);
  const annotationsToDelete = params.annotation
    .getAnnotations()
    .filter((annotation) =>
      selectorIdSet.has(getPdfAnnotationSelectorId(annotation.object)),
    )
    .map((annotation) => ({
      pageIndex: annotation.object.pageIndex,
      id: annotation.object.id,
    }));

  if (annotationsToDelete.length > 0) {
    params.annotation.deleteAnnotations(annotationsToDelete, params.documentId);
  }

  for (const selectorId of selectorIds) {
    removePdfSelectorFromViewerState({
      context: params.context,
      selectorId,
    });
    await params.context.bgModules.pageInteractions.deleteSelector({
      selectorContentId: selectorId,
    });
  }

  params.context.events.emitDetached({ type: "rerenderHighlights" });
  return true;
}

function executeEmbedPdfNativeAnnotationDelete(params: {
  registry: PluginRegistry | null;
  documentId: string;
  selectorId?: string;
}): boolean {
  const annotation = getEmbedPdfCapability<AnnotationCapability>(
    params.registry,
    "annotation",
  );
  const commands = getEmbedPdfCapability<CommandsCapability>(
    params.registry,
    "commands",
  );
  if (!annotation || !commands) {
    return false;
  }

  const annotationScope = annotation.forDocument(params.documentId);
  if (params.selectorId) {
    const matchedAnnotation = findEmbedPdfAnnotationForSelector({
      annotation: annotationScope,
      selectorId: params.selectorId,
    });
    if (!matchedAnnotation) {
      return false;
    }
    annotationScope.selectAnnotation?.(
      matchedAnnotation.object.pageIndex,
      matchedAnnotation.object.id,
    );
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
        ];
  const deleteCommandId = preferredCommandIds.find((commandId) => {
    try {
      commands.resolve(commandId);
      return true;
    } catch {
      return false;
    }
  });
  if (!deleteCommandId) {
    return false;
  }

  commands.execute(deleteCommandId, params.documentId, "api");
  return true;
}

function handlePdfKeyDown(
  logic: PdfDocumentRendererLogic,
  event: KeyboardEvent,
): void {
  const { context } = logic.inputs;
  const { registryRef, pendingPdfImageSelectionsRef } = logic;
  if (
    event.key === "Escape" &&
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
      event.preventDefault();
      event.stopPropagation();
    }
    return;
  }

  if (
    event.key !== "Backspace" ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey ||
    isEditableKeyboardEventTarget(event)
  ) {
    return;
  }

  const registry = registryRef.current;
  const annotation = getEmbedPdfCapability<AnnotationCapability>(
    registry,
    "annotation",
  );
  const documentManager = getEmbedPdfCapability<DocumentManagerCapability>(
    registry,
    "document-manager",
  );
  const documentId =
    annotation && documentManager
      ? getEmbedPdfActiveDocumentId({ documentManager })
      : null;
  if (!annotation || !documentId) {
    return;
  }

  const annotationScope = annotation.forDocument(documentId);
  if (
    !hasSelectedEmbedPdfAnnotations({
      annotation: annotationScope,
    })
  ) {
    return;
  }

  event.preventDefault();
  event.stopPropagation();
  if (
    !executeEmbedPdfNativeAnnotationDelete({
      registry,
      documentId,
    })
  ) {
    context.events.emitDetached({
      type: "showError",
      errorCategory: "red",
      message: "Failed to delete PDF highlight",
    });
  }
}

function handlePdfViewerEvent(
  logic: PdfDocumentRendererLogic,
  event: PdfViewerEvent,
): void {
  const { context, resolvedDocument } = logic.inputs;
  const {
    registryRef,
    pendingEmbedPdfSelectorDeletesRef,
    pendingPdfImageSelectionsRef,
    pendingEmbedPdfTextMarkupRecolorsRef,
  } = logic;
  if (event.type === "removeHighlight") {
    const annotation = getEmbedPdfCapability<AnnotationCapability>(
      registryRef.current,
      "annotation",
    );
    const documentManager = getEmbedPdfCapability<DocumentManagerCapability>(
      registryRef.current,
      "document-manager",
    );
    const documentId = getEmbedPdfActiveDocumentId({
      documentManager,
    });
    if (!annotation || !documentId) {
      return;
    }

    pendingEmbedPdfSelectorDeletesRef.current.add(event.contentId);
    deleteEmbedPdfSelectorAnnotations({
      annotation: annotation.forDocument(documentId),
      selectorId: event.contentId,
    });
    queueMicrotask(() => {
      pendingEmbedPdfSelectorDeletesRef.current.delete(event.contentId);
    });
    return;
  }

  if (event.type === "pdfImageSelectionCreateRequested") {
    const pendingSelection = pendingPdfImageSelectionsRef.current.get(
      event.selectionId,
    );
    if (!pendingSelection) {
      return;
    }

    pendingPdfImageSelectionsRef.current.delete(event.selectionId);
    void (async () => {
      const render = getEmbedPdfCapability<RenderCapability>(
        registryRef.current,
        "render",
      );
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
      });
      if (!selector) {
        return;
      }

      await openPdfImageSelectorReference({
        selector,
        event,
        context,
      });
      context.events.emitDetached({
        type: "highlightClicked",
        contentId: selector.id,
      });
    })().catch((error) => {
      context.services.logger.error("Failed to create PDF image selector", {
        error,
      });
      reportPdfViewerError({
        context,
        error,
        operation: "pdf-viewer:save-image-selector",
        message: "Failed to save PDF highlight",
      });
    });
    return;
  }

  if (event.type === "pdfImageSelectionColorChanged") {
    const pendingSelection = pendingPdfImageSelectionsRef.current.get(
      event.selectionId,
    );
    if (!pendingSelection) {
      return;
    }

    const annotation = getEmbedPdfCapability<AnnotationCapability>(
      registryRef.current,
      "annotation",
    );
    const updatedAnnotation = applyEmbedPdfAnnotationAppearancePatch(
      pendingSelection.annotation,
      { color: event.colorValue },
    );
    pendingPdfImageSelectionsRef.current.set(event.selectionId, {
      ...pendingSelection,
      annotation: updatedAnnotation,
    });
    annotation?.forDocument(pendingSelection.documentId).updateAnnotations([
      {
        pageIndex: pendingSelection.annotation.pageIndex,
        id: pendingSelection.annotation.id,
        patch: buildEmbedPdfAnnotationColorPatch(
          pendingSelection.annotation,
          event.colorValue,
        ),
      },
    ]);
    return;
  }

  if (event.type === "pdfImageSelectionDismissed") {
    const pendingSelection = pendingPdfImageSelectionsRef.current.get(
      event.selectionId,
    );
    if (!pendingSelection) {
      return;
    }
    pendingPdfImageSelectionsRef.current.delete(event.selectionId);
    const annotation = getEmbedPdfCapability<AnnotationCapability>(
      registryRef.current,
      "annotation",
    );
    annotation
      ?.forDocument(pendingSelection.documentId)
      .deleteAnnotation(
        pendingSelection.annotation.pageIndex,
        pendingSelection.annotation.id,
      );
    return;
  }

  if (event.type === "pdfSelectorColorChanged") {
    const annotation = getEmbedPdfCapability<AnnotationCapability>(
      registryRef.current,
      "annotation",
    );
    const documentManager = getEmbedPdfCapability<DocumentManagerCapability>(
      registryRef.current,
      "document-manager",
    );
    const documentId = getEmbedPdfActiveDocumentId({
      documentManager,
    });
    if (!annotation || !documentId) {
      return;
    }
    const selector =
      context.globalLogic.state.contentEntities[event.selectorId] ??
      context.globalLogic.state.contentEntities[event.selectorId];
    const annotationScope = annotation.forDocument(documentId);
    const mergedContentEntities = {
      ...context.globalLogic.state.contentEntities,
      ...context.globalLogic.state.contentEntities,
    };
    if (
      updateSelectedEmbedPdfSelectorAnnotationsColor({
        annotation: annotationScope,
        contentEntities: mergedContentEntities,
        selectorId: event.selectorId,
        color: event.colorValue,
      })
    ) {
      return;
    }
    if (
      selector?.type === "selector" &&
      selector.selector_type === "text_selector"
    ) {
      const existingAnnotationIds = annotationScope
        .getAnnotations()
        .filter(
          (trackedAnnotation) =>
            getPdfAnnotationSelectorId(trackedAnnotation.object) ===
            selector.id,
        )
        .map((trackedAnnotation) => trackedAnnotation.object.id);

      if (existingAnnotationIds.length === 0) {
        context.events.emitDetached({
          type: "rerenderHighlights",
        });
        return;
      }

      pendingEmbedPdfTextMarkupRecolorsRef.current.set(selector.id, {
        selectorId: selector.id,
        annotationIds: new Set(existingAnnotationIds),
      });

      if (
        !deleteEmbedPdfSelectorAnnotations({
          annotation: annotationScope,
          selectorId: selector.id,
        })
      ) {
        pendingEmbedPdfTextMarkupRecolorsRef.current.delete(selector.id);
      }
      return;
    }

    updateEmbedPdfSelectorAnnotationsColor({
      annotation: annotationScope,
      selectorId: event.selectorId,
      color: event.colorValue,
    });
    return;
  }
}

/** How long the reader waits for the first page image once the pages are laid out. */
const PDF_FIRST_PAGE_RENDER_WAIT_MS = 2_000;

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
  rendererLogic.rememberEmbedPdfRegistry(registry);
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

    const activeDocumentId = getEmbedPdfActiveDocumentId({
      documentManager,
    });
    if (activeDocumentId !== event.documentId) {
      return;
    }

    const selectionKey = `${event.documentId}:${event.state.selectedUids.join(",")}`;
    if (previousPdfSelectionKeyRef.current === selectionKey) {
      return;
    }
    rendererLogic.setPreviousPdfSelectionKey(selectionKey);

    const annotationScope = annotation.forDocument(event.documentId);
    dismissPendingEmbedPdfImageSelectionsAfterNativeDeselection({
      pendingSelections: pendingPdfImageSelectionsRef.current,
      selectedUids: event.state.selectedUids,
      annotation,
      documentId: event.documentId,
      events: context.events,
    });
    const mergedContentEntities = {
      ...context.globalLogic.state.contentEntities,
      ...context.globalLogic.state.contentEntities,
    };
    const nextFocusedSelectorIds = new Set(
      getSelectedMemexPdfSelectorIds({
        annotation: annotationScope,
        contentEntities: mergedContentEntities,
      }),
    );
    syncFocusedEmbedPdfSelectorColors({
      annotation: annotationScope,
      previousFocusedSelectorIds: focusedPdfSelectorIdsRef.current,
      nextFocusedSelectorIds,
      contentEntities: mergedContentEntities,
      context,
      colorUtils: context.uiCapabilities.annotations.colorUtils,
    });
    rendererLogic.setFocusedPdfSelectorIds(nextFocusedSelectorIds);
    if (event.state.selectedUids.length === 0) {
      rendererLogic.setPreviousPdfSelectionKey(null);
    }
  });
  if (annotationStateCleanup) {
    cleanups.push(annotationStateCleanup);
  }
  const zoomStateCleanup = zoom?.onStateChange(() => {
    publishPdfToolbarControls();
  });
  if (zoomStateCleanup) {
    cleanups.push(zoomStateCleanup);
  }
  const searchStateCleanup = search?.onStateChange(() => {
    publishPdfToolbarControls();
  });
  if (searchStateCleanup) {
    cleanups.push(searchStateCleanup);
  }
  const spreadCleanup = spread?.onSpreadChange(() => {
    publishPdfToolbarControls();
  });
  if (spreadCleanup) {
    cleanups.push(spreadCleanup);
  }
  const scrollStateCleanup = scroll?.onStateChange(() => {
    publishPdfToolbarControls();
  });
  if (scrollStateCleanup) {
    cleanups.push(scrollStateCleanup);
  }
  const historyStateCleanup = history?.onHistoryChange(() => {
    publishPdfToolbarControls();
  });
  if (historyStateCleanup) {
    cleanups.push(historyStateCleanup);
  }
  const toolbarDocumentId = getEmbedPdfActiveDocumentId({
    documentManager,
  });
  const sidebarCleanup = toolbarDocumentId
    ? ui?.forDocument(toolbarDocumentId).onSidebarChanged(() => {
        publishPdfToolbarControls();
      })
    : undefined;
  if (sidebarCleanup) {
    cleanups.push(sidebarCleanup);
  }
  const finalizedNativeSelectionActions =
    new WeakSet<PendingEmbedPdfNativeTextSelectionAction>();
  const annotationLoadedCleanup = annotation?.onAnnotationEvent((event) => {
    if (event.type !== "loaded") {
      if (event.type === "delete") {
        const contentEntities = {
          ...context.globalLogic.state.contentEntities,
          ...context.globalLogic.state.contentEntities,
        };
        const deletedTarget = getMemexPdfSelectorTarget({
          annotation: event.annotation,
          contentEntities,
        });
        if (!deletedTarget) {
          return;
        }
        const { selectorId } = deletedTarget;

        const pendingRecolor =
          pendingEmbedPdfTextMarkupRecolorsRef.current.get(selectorId);
        if (pendingRecolor) {
          pendingRecolor.annotationIds.delete(event.annotation.id);
          if (pendingRecolor.annotationIds.size === 0) {
            pendingEmbedPdfTextMarkupRecolorsRef.current.delete(selectorId);
            context.events.emitDetached({
              type: "rerenderHighlights",
            });
          }
          return;
        }

        if (pendingEmbedPdfSelectorDeletesRef.current.has(selectorId)) {
          return;
        }
        // A chat citation's highlight is only shown, never stored:
        // removing it leaves the cited chunk alone.
        const deletedSelector = contentEntities[selectorId];
        if (
          deletedSelector?.type === "selector" &&
          deletedSelector.selector_type === "text_chunk"
        ) {
          return;
        }

        const removedReferences = Object.fromEntries(
          Object.entries(
            context.globalLogic.state.referencesByContentEntityId,
          ).flatMap(([contentId, references]) => {
            const contentEntityIds = filterContentEntityReferences(
              references.contentEntityIds,
              (reference) => reference.id === selectorId,
            );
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
              : [];
          }),
        );
        pendingEmbedPdfSelectorDeletesRef.current.add(selectorId);
        removePdfSelectorFromViewerState({
          context,
          selectorId,
        });
        context.events.emitDetached({
          type: "rerenderHighlights",
        });
        void context.bgModules.pageInteractions
          .deleteSelector({
            selectorContentId: selectorId,
          })
          .catch((error) => {
            context.services.logger.error("Failed to delete PDF selector", {
              error,
            });
            if (
              deletedSelector &&
              !context.globalLogic.state.contentEntities[selectorId]
            ) {
              context.globalLogic.addContentEntitiesToCache([deletedSelector]);
            }
            context.globalLogic.mergeReferencesByContentEntityId(
              removedReferences,
            );
            context.events.emitDetached({
              type: "rerenderHighlights",
            });
            reportPdfViewerError({
              context,
              error,
              operation: "pdf-viewer:delete-selector",
              message: "Failed to delete PDF highlight",
            });
          })
          .finally(() => {
            pendingEmbedPdfSelectorDeletesRef.current.delete(selectorId);
          });
        return;
      }
      if (!shouldPersistEmbedPdfAnnotationEvent(event)) {
        return;
      }
      const saveKey = `${event.documentId}:${event.annotation.id}`;
      const existingEntity =
        context.globalLogic.state.contentEntities?.[event.annotation.id];
      if (
        shouldConfirmEmbedPdfAnnotationBeforePersistence({
          annotation: event.annotation,
          documentId: event.documentId,
          confirmTextMarkupAnnotations: pdfConfirmTextMarkupAnnotations,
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
        });
        return;
      }
      if (nativeAnnotationSaveIdsRef.current.has(saveKey)) {
        return;
      }
      nativeAnnotationSaveIdsRef.current.add(saveKey);
      const currentAction = pendingNativePdfTextSelectionActionRef.current;
      const pendingAction =
        event.type === "create" &&
        isTextMarkupAnnotation(event.annotation) &&
        currentAction?.documentId === event.documentId
          ? currentAction
          : null;
      const cachedSelection = latestPdfTextSelectionRef.current;
      const savePromise = (async () => {
        const shouldCreateOptimisticReferenceAnnotation =
          event.type === "create" &&
          isTextMarkupAnnotation(event.annotation) &&
          pendingAction == null;
        let didCreateOptimisticReferenceAnnotation = false;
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
          });
        const selector = await saveEmbedPdfPaintedAnnotationSelector({
          annotation: event.annotation,
          render,
          documentId: event.documentId,
          context,
          resolvedDocument,
          text: annotationText || undefined,
          getAppearancePatch: () =>
            pendingAnnotationAppearancePatchesRef.current.get(saveKey),
          skipPersistence: shouldCreateOptimisticReferenceAnnotation,
          onOptimisticSelector: shouldCreateOptimisticReferenceAnnotation
            ? async ({ selector, imageEntity }) => {
                didCreateOptimisticReferenceAnnotation = true;
                cacheEmbedPdfSelectorReference({
                  selector,
                  imageEntity,
                  context,
                });
                await savePdfSelectorReferenceAnnotation({
                  selector,
                  context,
                });
              }
            : undefined,
        });

        return {
          selector,
          didCreateOptimisticReferenceAnnotation,
        };
      })();
      const selectorSavePromise = savePromise.then(({ selector }) => selector);
      nativeAnnotationSavePromisesRef.current.set(saveKey, selectorSavePromise);
      void selectorSavePromise.catch(() => undefined);
      void savePromise
        .then(async (result) => {
          let action: PendingEmbedPdfNativeTextSelectionAction | null = null;
          if (
            result.selector &&
            pendingAction &&
            !finalizedNativeSelectionActions.has(pendingAction)
          ) {
            finalizedNativeSelectionActions.add(pendingAction);
            action = pendingAction;
          }
          const followUp = await finalizeSavedEmbedPdfAnnotationSelector({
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
          });
          if (
            followUp.shouldClearPendingAction &&
            pendingNativePdfTextSelectionActionRef.current === action
          ) {
            rendererLogic.clearPendingNativePdfTextSelectionAction();
          }
        })
        .catch((error) => {
          if (
            pendingNativePdfTextSelectionActionRef.current === pendingAction
          ) {
            rendererLogic.clearPendingNativePdfTextSelectionAction();
          }
          context.services.logger.error(
            "Failed to save PDF annotation selector",
            { error },
          );
          reportPdfViewerError({
            context,
            error,
            operation: "pdf-viewer:save-annotation-selector",
            message: "Failed to save PDF annotation",
          });
        })
        .finally(() => {
          nativeAnnotationSaveIdsRef.current.delete(saveKey);
          nativeAnnotationSavePromisesRef.current.delete(saveKey);
          pendingAnnotationAppearancePatchesRef.current.delete(saveKey);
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
  // The reader shows its loading state until the first page image is
  // rendered (a tile is ready), or until EmbedPDF shows its error for a
  // document that fails to open. EmbedPDF reports no failed page render, so
  // once the pages are laid out the viewer shows after a bounded wait even
  // without a rendered tile. The emitters replay their last event, so a page
  // rendered before this callback still reports.
  let hasReportedDocumentRendered = false;
  const reportDocumentRendered = () => {
    if (hasReportedDocumentRendered) {
      return;
    }
    hasReportedDocumentRendered = true;
    rendererLogic.scheduleDocumentRendered(onDocumentRendered);
  };
  const tiling = getEmbedPdfCapability<TilingCapability>(registry, "tiling");
  const tileRenderingCleanup = tiling?.onTileRendering((event) => {
    const hasRenderedTile = Object.values(event.tiles).some((tiles) =>
      tiles.some((tile) => tile.status === "ready"),
    );
    if (hasRenderedTile) {
      reportDocumentRendered();
    }
  });
  if (tileRenderingCleanup) {
    cleanups.push(tileRenderingCleanup);
  }
  let firstPageRenderWaitTimeout: number | null = null;
  const layoutReadyCleanup = scroll?.onLayoutReady((event) => {
    if (!event.isInitial || hasReportedDocumentRendered) {
      return;
    }
    if (!tiling) {
      reportDocumentRendered();
      return;
    }
    firstPageRenderWaitTimeout ??= window.setTimeout(
      reportDocumentRendered,
      PDF_FIRST_PAGE_RENDER_WAIT_MS,
    );
  });
  if (layoutReadyCleanup) {
    cleanups.push(layoutReadyCleanup);
  }
  cleanups.push(() => {
    if (firstPageRenderWaitTimeout != null) {
      window.clearTimeout(firstPageRenderWaitTimeout);
    }
  });
  const documentErrorCleanup = documentManager?.onDocumentError(
    reportDocumentRendered,
  );
  if (documentErrorCleanup) {
    cleanups.push(documentErrorCleanup);
  }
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
    reportDocumentRendered();
  }
}

const PDF_RENDERER_VIEWER_ACTIONS: PdfRendererViewerActions = {
  handleReady: handleEmbedPdfReady,
  handleKeyDown: handlePdfKeyDown,
  handleViewerEvent: handlePdfViewerEvent,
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

  const config: PDFViewerConfig | null = rendererState.pdfObjectUrl
    ? createEmbedPdfViewerConfig(rendererState.pdfObjectUrl)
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
            onReady={rendererLogic.handleEmbedPdfReady}
          />
        </div>
      }
      {pdfDesktopToolbar}
      <ConfirmationDialog logic={rendererLogic.plugins.confirmation} />
    </>
  );
};
