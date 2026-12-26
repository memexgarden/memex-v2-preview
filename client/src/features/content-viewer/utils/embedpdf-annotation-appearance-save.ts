import type { PdfAnnotationObject } from "@embedpdf/models";
import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { AccountChangedError } from "@/features/core/utils/require-current-account";
import type { AnnotationCapability } from "@embedpdf/react-pdf-viewer";
import type {
  PdfRendererContext,
  PdfRendererRef,
  PendingEmbedPdfAnnotationAppearancePatch,
  PersistedEmbedPdfSelector,
} from "./pdf-renderer-types";
import {
  fetchSavedEmbedPdfSelectorById,
  getEmbedPdfAnnotationSaveKey,
  getReferenceableEmbedPdfSelectorById,
} from "./embedpdf-saved-selector";
import {
  applyEmbedPdfAnnotationAppearancePatch,
  buildEmbedPdfAnnotationColorPatch,
  mergeEmbedPdfAnnotationAppearancePatch,
} from "./embedpdf-annotation-appearance";
import {
  getHighlightColorValue,
  getPdfAnnotationColorId,
} from "./pdf-highlight-colors";
import { getDirectEmbedPdfSelectorIdCandidates } from "./embedpdf-selector-ids";
import { getPdfTextSelectorMarkupType } from "./embedpdf-annotations";
import { getPdfTextMarkupSubtype } from "./embedpdf-annotation-kinds";
import {
  isLoggedDefect,
  submitSelectorWrite,
} from "@/features/core/utils/selector-write-order";

const attempt = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error) => error });

function recordPendingEmbedPdfAnnotationAppearancePatch(params: {
  pendingAnnotationAppearancePatchesRef: PdfRendererRef<
    Map<string, PendingEmbedPdfAnnotationAppearancePatch>
  >;
  documentId: string;
  annotation: Pick<PdfAnnotationObject, "id">;
  patch: PendingEmbedPdfAnnotationAppearancePatch;
}): void {
  const saveKey = getEmbedPdfAnnotationSaveKey({
    documentId: params.documentId,
    annotation: params.annotation,
  });
  params.pendingAnnotationAppearancePatchesRef.current.set(
    saveKey,
    mergeEmbedPdfAnnotationAppearancePatch(
      params.pendingAnnotationAppearancePatchesRef.current.get(saveKey),
      params.patch,
    ),
  );
}

function buildEmbedPdfSelectorWithAppearancePatch(params: {
  selector: PersistedEmbedPdfSelector;
  annotation: PdfAnnotationObject;
  patch: PendingEmbedPdfAnnotationAppearancePatch;
  context: Pick<PdfRendererContext, "globalLogic">;
}): PersistedEmbedPdfSelector {
  const effectiveAnnotation = applyEmbedPdfAnnotationAppearancePatch(
    params.annotation,
    params.patch,
  );
  const color =
    params.patch.color != null
      ? getPdfAnnotationColorId({
          annotation: effectiveAnnotation,
          context: params.context,
        })
      : "color" in params.selector
        ? params.selector.color
        : undefined;
  const updatedAt = Date.now();

  if (params.selector.selector_type === "text_selector") {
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
    };
  }

  return {
    ...params.selector,
    ...(color != null ? { color } : {}),
    updated_at: updatedAt,
  };
}

/** Shows the stored appearance of the annotation again. */
function restoreEmbedPdfAnnotationAppearance(params: {
  annotation: PdfAnnotationObject;
  annotationScope: Pick<
    ReturnType<AnnotationCapability["forDocument"]>,
    "updateAnnotations"
  >;
  selector: PersistedEmbedPdfSelector;
  patch: PendingEmbedPdfAnnotationAppearancePatch;
  context: Pick<PdfRendererContext, "globalLogic">;
}): void {
  const { annotation, selector, patch } = params;
  const color = "color" in selector ? selector.color : undefined;
  const markupStyle =
    selector.selector_type === "text_selector"
      ? getPdfTextSelectorMarkupType(selector)
      : null;
  params.annotationScope.updateAnnotations([
    {
      pageIndex: annotation.pageIndex,
      id: annotation.id,
      patch: {
        ...(patch.textMarkupStyle && markupStyle
          ? { type: getPdfTextMarkupSubtype(markupStyle) }
          : {}),
        ...(patch.color != null
          ? buildEmbedPdfAnnotationColorPatch(
              annotation,
              getHighlightColorValue({ context: params.context, color }),
            )
          : {}),
      },
    },
  ]);
}

type AppearanceSaveParams = {
  annotations: PdfAnnotationObject[];
  annotationScope?: Pick<
    ReturnType<AnnotationCapability["forDocument"]>,
    "getAnnotationById" | "updateAnnotations"
  >;
  documentId: string;
  context: Pick<PdfRendererContext, "bgModules" | "globalLogic">;
  nativeAnnotationSavePromisesRef: PdfRendererRef<
    Map<string, Promise<PersistedEmbedPdfSelector | null>>
  >;
  pendingAnnotationAppearancePatchesRef: PdfRendererRef<
    Map<string, PendingEmbedPdfAnnotationAppearancePatch>
  >;
  patch: PendingEmbedPdfAnnotationAppearancePatch;
};

/** Finds the selector to change. A new annotation gets it from its own save. */
function findSelectorOfAppearanceChange(
  params: AppearanceSaveParams,
  annotation: PdfAnnotationObject,
): Effect.Effect<PersistedEmbedPdfSelector | null, unknown> {
  return Effect.gen(function* () {
    const { context } = params;
    const saveKey = getEmbedPdfAnnotationSaveKey({
      documentId: params.documentId,
      annotation,
    });
    const pendingSave =
      params.nativeAnnotationSavePromisesRef.current.get(saveKey);

    let selector: PersistedEmbedPdfSelector | null = null;
    for (const selectorId of getDirectEmbedPdfSelectorIdCandidates(
      annotation,
    )) {
      selector =
        getReferenceableEmbedPdfSelectorById({
          selectorId,
          contentEntities: context.globalLogic.state.contentEntities,
        }) ?? (yield* fetchSavedEmbedPdfSelectorById({ selectorId, context }));
      if (selector) {
        break;
      }
    }

    if (!selector || pendingSave) {
      recordPendingEmbedPdfAnnotationAppearancePatch({
        pendingAnnotationAppearancePatchesRef:
          params.pendingAnnotationAppearancePatchesRef,
        documentId: params.documentId,
        annotation,
        patch: params.patch,
      });
    }
    if (selector || !pendingSave) {
      return selector;
    }
    // The save can be past the point where it reads the recorded patch. The
    // owner of the save reports its failure, and then there is no selector.
    return yield* attempt(() => pendingSave).pipe(
      Effect.catch(() => Effect.succeed(null)),
    );
  });
}

function saveAppearanceOfAnnotation(
  params: AppearanceSaveParams & { userId: string | undefined },
  annotation: PdfAnnotationObject,
  optimisticAnnotation: PdfAnnotationObject | undefined,
): Effect.Effect<void, unknown> {
  const { annotationScope, context, patch, userId } = params;
  const { globalLogic } = context;
  return Effect.gen(function* () {
    const selector = yield* findSelectorOfAppearanceChange(params, annotation);
    if (!selector) {
      return;
    }
    if (userId !== undefined && globalLogic.state.user?.id !== userId) {
      return yield* Effect.fail(new AccountChangedError());
    }
    const change = (base: PersistedEmbedPdfSelector) =>
      buildEmbedPdfSelectorWithAppearancePatch({
        selector: base,
        annotation,
        patch,
        context,
      });
    const optimisticSelector = change(selector);
    globalLogic.addContentEntitiesToCache([optimisticSelector]);
    const cachedSelector = globalLogic.state.contentEntities[selector.id];
    yield* submitSelectorWrite({
      globalLogic,
      selectorId: selector.id,
      userId,
      stored: selector,
      undo: (storedSelector) => {
        if (globalLogic.state.contentEntities[selector.id] === cachedSelector) {
          if (storedSelector) {
            globalLogic.addContentEntitiesToCache([storedSelector]);
          } else {
            globalLogic.removeViewerSelectorFromCache(selector.id);
          }
        }
        const shownSelector =
          getReferenceableEmbedPdfSelectorById({
            selectorId: selector.id,
            contentEntities: globalLogic.state.contentEntities,
          }) ?? storedSelector;
        if (
          shownSelector &&
          optimisticAnnotation &&
          annotationScope?.getAnnotationById(annotation.id)?.object ===
            optimisticAnnotation
        ) {
          restoreEmbedPdfAnnotationAppearance({
            annotation,
            annotationScope,
            selector: shownSelector,
            patch,
            context,
          });
        }
      },
      write: ({ writes, isNewest, isSameAccount }) => {
        // A save that ran before this one can have a new place or image.
        const updatedSelector =
          writes.rebuilt && writes.stored
            ? change(writes.stored)
            : optimisticSelector;
        const changedFields: string[] = [];
        if (patch.color != null) changedFields.push("color");
        if (
          patch.textMarkupStyle &&
          updatedSelector.selector_type === "text_selector"
        ) {
          changedFields.push("position");
        }
        return attempt(() =>
          context.bgModules.pageInteractions.updateSelector({
            selector: updatedSelector,
            changedFields,
            expectedUserId: userId,
          }),
        ).pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              writes.stored = updatedSelector;
              if (
                updatedSelector !== optimisticSelector &&
                isNewest() &&
                isSameAccount()
              ) {
                globalLogic.addContentEntitiesToCache([updatedSelector]);
              }
            }),
          ),
        );
      },
    });
  });
}

/**
 * Saves a new color or markup style of the selected annotations. The save
 * finishes after the viewer closes. Rejects when a selector is not saved.
 */
export function persistSelectedEmbedPdfAnnotationAppearance(
  params: AppearanceSaveParams,
): Promise<void> {
  const userId = params.context.globalLogic.state.user?.id;
  const changes = params.annotations.map((annotation) => ({
    annotation,
    optimistic: params.annotationScope?.getAnnotationById(annotation.id)
      ?.object,
  }));
  return runBoundaryEffect(
    Effect.gen(function* () {
      const failures: unknown[] = [];
      for (const { annotation, optimistic } of changes) {
        yield* saveAppearanceOfAnnotation(
          { ...params, userId },
          annotation,
          optimistic,
        ).pipe(
          Effect.catch((error) => Effect.sync(() => failures.push(error))),
        );
      }
      if (failures.length > 0) {
        const unlogged = failures.filter((error) => !isLoggedDefect(error));
        return yield* Effect.fail(
          unlogged.length > 0
            ? new AggregateError(unlogged, "Failed to update PDF annotations")
            : failures[0],
        );
      }
    }),
  );
}
