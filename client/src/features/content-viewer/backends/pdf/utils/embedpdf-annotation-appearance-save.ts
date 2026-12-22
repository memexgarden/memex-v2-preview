import type { PdfAnnotationObject } from "@embedpdf/models";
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
import { getPdfTextSelectorMarkupType } from "../embedpdf-annotations";
import { getPdfTextMarkupSubtype } from "./embedpdf-annotation-kinds";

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

export async function persistSelectedEmbedPdfAnnotationAppearance(params: {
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
}): Promise<void> {
  const optimisticAnnotations = params.annotations.map((annotation) => ({
    annotation,
    optimistic: params.annotationScope?.getAnnotationById(annotation.id)
      ?.object,
  }));
  const failures: unknown[] = [];

  for (const { annotation, optimistic } of optimisticAnnotations) {
    const saveKey = getEmbedPdfAnnotationSaveKey({
      documentId: params.documentId,
      annotation,
    });
    const pendingSave =
      params.nativeAnnotationSavePromisesRef.current.has(saveKey);

    let selector: PersistedEmbedPdfSelector | null = null;
    for (const selectorId of getDirectEmbedPdfSelectorIdCandidates(
      annotation,
    )) {
      selector =
        getReferenceableEmbedPdfSelectorById({
          selectorId,
          contentEntities: params.context.globalLogic.state.contentEntities,
        }) ??
        (await fetchSavedEmbedPdfSelectorById({
          selectorId,
          context: params.context,
        }));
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

    if (!selector) {
      continue;
    }

    const updatedSelector = buildEmbedPdfSelectorWithAppearancePatch({
      selector,
      annotation,
      patch: params.patch,
      context: params.context,
    });
    const { globalLogic } = params.context;
    globalLogic.addContentEntitiesToCache([updatedSelector]);
    const optimisticSelector = globalLogic.state.contentEntities[selector.id];
    try {
      await params.context.bgModules.pageInteractions.updateSelector({
        selector: updatedSelector,
      });
    } catch (error) {
      if (
        globalLogic.state.contentEntities[selector.id] === optimisticSelector
      ) {
        globalLogic.addContentEntitiesToCache([selector]);
      }
      if (
        optimistic &&
        params.annotationScope?.getAnnotationById(annotation.id)?.object ===
          optimistic
      ) {
        const persistedSelector =
          getReferenceableEmbedPdfSelectorById({
            selectorId: selector.id,
            contentEntities: params.context.globalLogic.state.contentEntities,
          }) ?? selector;
        const color =
          "color" in persistedSelector ? persistedSelector.color : undefined;
        const markupStyle =
          persistedSelector.selector_type === "text_selector"
            ? getPdfTextSelectorMarkupType(persistedSelector)
            : null;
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
        ]);
      }
      failures.push(error);
    }
  }
  if (failures.length > 0) {
    throw new AggregateError(failures, "Failed to update PDF annotations");
  }
}
