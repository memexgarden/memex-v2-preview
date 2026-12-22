import {
  type ContentEntity,
  type ContentEntityReference,
  filterContentEntityReferences,
} from "@app/common/features/page-interactions/types";
import type { PdfAnnotationObject } from "@embedpdf/models";
import type {
  EmbedPdfAnnotationSelectionReader,
  PdfRendererContext,
  PdfRendererRef,
  PendingEmbedPdfTextMarkupRecolor,
} from "./pdf-renderer-types";
import {
  getMemexPdfSelectorTarget,
  getPdfAnnotationSelectorId,
  getSelectedMemexPdfSelectorIds,
} from "./embedpdf-selector-ids";
import { reportPdfViewerError } from "./pdf-viewer-error-report";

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

function removePdfSelectorFromViewerState(params: {
  context: Pick<PdfSelectorDeletionContext, "globalLogic">;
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

/**
 * Deletes the stored selector of an annotation that was deleted in EmbedPDF.
 * A failed delete puts the selector and its references back.
 */
export function deleteSelectorOfDeletedEmbedPdfAnnotation(params: {
  annotation: PdfAnnotationObject;
  context: Pick<
    PdfRendererContext,
    "bgModules" | "events" | "globalLogic" | "services"
  >;
  pendingEmbedPdfTextMarkupRecolorsRef: PdfRendererRef<
    Map<string, PendingEmbedPdfTextMarkupRecolor>
  >;
  pendingEmbedPdfSelectorDeletesRef: PdfRendererRef<Set<string>>;
}): void {
  const {
    context,
    pendingEmbedPdfTextMarkupRecolorsRef,
    pendingEmbedPdfSelectorDeletesRef,
  } = params;
  const contentEntities = {
    ...context.globalLogic.state.contentEntities,
    ...context.globalLogic.state.contentEntities,
  };
  const deletedTarget = getMemexPdfSelectorTarget({
    annotation: params.annotation,
    contentEntities,
  });
  if (!deletedTarget) {
    return;
  }
  const { selectorId } = deletedTarget;

  const pendingRecolor =
    pendingEmbedPdfTextMarkupRecolorsRef.current.get(selectorId);
  if (pendingRecolor) {
    pendingRecolor.annotationIds.delete(params.annotation.id);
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
      context.globalLogic.mergeReferencesByContentEntityId(removedReferences);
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
}
