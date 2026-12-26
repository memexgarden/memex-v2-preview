import { trackAccount } from "@/features/core/utils/track-account";
import { Cause, Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type {
  AnnotationCapability,
  DocumentManagerCapability,
  PluginRegistry,
  RenderCapability,
} from "@embedpdf/react-pdf-viewer";
import type {
  PdfDocumentRendererProps,
  PdfRendererContext,
  PdfRendererRef,
  PendingEmbedPdfImageSelection,
  PendingEmbedPdfTextMarkupRecolor,
} from "./pdf-renderer-types";
import type { PdfViewerEvent } from "../ui/pdf-document-renderer-logic";
import {
  getEmbedPdfActiveDocumentId,
  getEmbedPdfCapability,
} from "./embedpdf-capabilities";
import {
  deleteEmbedPdfSelectorAnnotations,
  updateEmbedPdfSelectorAnnotationsColor,
  updateSelectedEmbedPdfSelectorAnnotationsColor,
} from "./embedpdf-annotation-updates";
import { saveEmbedPdfPaintedAnnotationSelector } from "./embedpdf-selector-save";
import {
  applyEmbedPdfAnnotationAppearancePatch,
  buildEmbedPdfAnnotationColorPatch,
} from "./embedpdf-annotation-appearance";
import { getHighlightColorValue } from "./pdf-highlight-colors";
import { openPdfImageSelectorReference } from "./embedpdf-selector-reference";
import { reportPdfViewerError } from "./pdf-viewer-error-report";
import { isLoggedDefect } from "@/features/core/utils/selector-write-order";
import { getPdfAnnotationSelectorId } from "./embedpdf-selector-ids";

export function handlePdfViewerEvent(params: {
  context: Pick<
    PdfRendererContext,
    "bgModules" | "events" | "globalLogic" | "services"
  >;
  resolvedDocument: PdfDocumentRendererProps["resolvedDocument"];
  registryRef: PdfRendererRef<PluginRegistry | null>;
  pendingEmbedPdfSelectorDeletesRef: PdfRendererRef<Set<string>>;
  pendingPdfImageSelectionsRef: PdfRendererRef<
    Map<string, PendingEmbedPdfImageSelection>
  >;
  pendingEmbedPdfTextMarkupRecolorsRef: PdfRendererRef<
    Map<string, PendingEmbedPdfTextMarkupRecolor>
  >;
  event: PdfViewerEvent;
}): void {
  const {
    context,
    resolvedDocument,
    registryRef,
    pendingEmbedPdfSelectorDeletesRef,
    pendingPdfImageSelectionsRef,
    pendingEmbedPdfTextMarkupRecolorsRef,
    event,
  } = params;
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
    const isSameAccount = trackAccount(() => context.globalLogic.state);
    void runBoundaryEffect(
      Effect.gen(function* () {
        const render = getEmbedPdfCapability<RenderCapability>(
          registryRef.current,
          "render",
        );
        const selector = yield* Effect.tryPromise({
          try: () =>
            saveEmbedPdfPaintedAnnotationSelector({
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
            }),
          catch: (error) => error,
        });
        if (!selector || !isSameAccount()) {
          return;
        }

        yield* openPdfImageSelectorReference({
          selector,
          event,
          context,
          isSameAccount,
        });
        if (!isSameAccount()) return;
        context.events.emitDetached({
          type: "highlightClicked",
          contentId: selector.id,
        });
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.sync(() => {
            const error = Cause.squash(cause);
            if (!isLoggedDefect(error)) {
              context.services.logger.error(
                "Failed to create PDF image selector",
                { error },
              );
            }
            if (!isSameAccount()) return;
            reportPdfViewerError({
              context,
              error,
              operation: "pdf-viewer:save-image-selector",
              message: "Failed to save PDF highlight",
            });
          }),
        ),
      ),
    );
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
