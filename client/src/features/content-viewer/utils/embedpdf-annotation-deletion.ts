import { trackAccount } from "@/features/core/utils/track-account";
import {
  type ContentEntity,
  type ContentEntityReference,
  filterContentEntityReferences,
} from "@app/common/features/page-interactions/types";
import type { PdfAnnotationObject } from "@embedpdf/models";
import { Cause, Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type {
  PdfRendererContext,
  PdfRendererRef,
  PendingEmbedPdfTextMarkupRecolor,
} from "./pdf-renderer-types";
import { getMemexPdfSelectorTarget } from "./embedpdf-selector-ids";
import { isEmbedPdfReferenceableSelector } from "./embedpdf-selector-save";
import {
  isLoggedDefect,
  submitSelectorWrite,
} from "@/features/core/utils/selector-write-order";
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
  const userId = context.globalLogic.state.user?.id;
  const isSameAccount = trackAccount(() => context.globalLogic.state);
  void runBoundaryEffect(
    submitSelectorWrite({
      globalLogic: context.globalLogic,
      selectorId,
      userId,
      stored:
        deletedSelector && isEmbedPdfReferenceableSelector(deletedSelector)
          ? deletedSelector
          : undefined,
      // The server deletes by ID, so no value of a failed change is sent.
      runsAfterFailure: true,
      undo: (storedSelector) => {
        // Its creation failed, so there is no highlight to show again.
        if (deletedSelector && !storedSelector) {
          return;
        }
        if (
          storedSelector &&
          !context.globalLogic.state.contentEntities[selectorId]
        ) {
          context.globalLogic.addContentEntitiesToCache([storedSelector]);
        }
        context.globalLogic.mergeReferencesByContentEntityId(removedReferences);
        context.events.emitDetached({
          type: "rerenderHighlights",
        });
      },
      write: () =>
        Effect.tryPromise({
          try: () =>
            context.bgModules.pageInteractions.deleteSelector({
              selectorContentId: selectorId,
              expectedUserId: userId,
            }),
          catch: (error) => error,
        }),
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.sync(() => {
          const error = Cause.squash(cause);
          if (!isLoggedDefect(error)) {
            context.services.logger.error("Failed to delete PDF selector", {
              error,
            });
          }
          reportPdfViewerError({
            context,
            error,
            operation: "pdf-viewer:delete-selector",
            message: "Failed to delete PDF highlight",
            isSameAccount,
          });
        }),
      ),
      Effect.ensuring(
        Effect.sync(() => {
          pendingEmbedPdfSelectorDeletesRef.current.delete(selectorId);
        }),
      ),
    ),
  );
}
