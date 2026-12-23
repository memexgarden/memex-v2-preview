import type { PdfAnnotationObject } from "@embedpdf/models";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type {
  AnnotationCapability,
  PluginRegistry,
  RenderCapability,
  ScrollCapability,
  SelectionCapability,
  ViewportCapability,
} from "@embedpdf/react-pdf-viewer";
import type {
  CachedEmbedPdfTextSelection,
  PdfDocumentRendererProps,
  PdfRendererContext,
  PdfRendererRef,
  PendingEmbedPdfAnnotationAppearancePatch,
  PendingEmbedPdfImageSelection,
  PersistedEmbedPdfSelector,
} from "./pdf-renderer-types";
import {
  isEmbedPdfReferenceableSelector,
  saveEmbedPdfPaintedAnnotationSelector,
} from "./embedpdf-selector-save";
import { getDirectEmbedPdfSelectorIdCandidates } from "./embedpdf-selector-ids";
import { isTextMarkupAnnotation } from "./embedpdf-annotation-kinds";
import { getEmbedPdfCapability } from "./embedpdf-capabilities";
import {
  getEmbedPdfAnnotationTextFromActiveSelection,
  getEmbedPdfAnnotationTextFromDom,
  getEmbedPdfAnnotationTextFromSelectionData,
  getPdfAnnotationText,
} from "./embedpdf-annotation-text";
import { syncEmbedPdfAnnotationMemexSelectorIds } from "./embedpdf-annotation-updates";
import { openPdfImageSelectorReference } from "./embedpdf-selector-reference";

export function getEmbedPdfAnnotationSaveKey(params: {
  documentId: string;
  annotation: Pick<PdfAnnotationObject, "id">;
}): string {
  return `${params.documentId}:${params.annotation.id}`;
}

export function getReferenceableEmbedPdfSelectorById(params: {
  selectorId: string;
  contentEntities: Record<string, ContentEntity | undefined>;
}): PersistedEmbedPdfSelector | null {
  const selector = params.contentEntities[params.selectorId];
  return selector && isEmbedPdfReferenceableSelector(selector)
    ? selector
    : null;
}

export async function fetchSavedEmbedPdfSelectorById(params: {
  selectorId: string;
  context: Pick<PdfRendererContext, "bgModules" | "globalLogic">;
}): Promise<PersistedEmbedPdfSelector | null> {
  const fetchedEntities =
    await params.context.bgModules.pageInteractions.getContentEntities({
      contentIds: [params.selectorId],
    });
  if (fetchedEntities.length > 0) {
    params.context.globalLogic.addContentEntitiesToCache(fetchedEntities);
  }

  const selector = fetchedEntities.find(
    (entity): entity is PersistedEmbedPdfSelector =>
      isEmbedPdfReferenceableSelector(entity) &&
      entity.id === params.selectorId,
  );
  return selector ?? null;
}

async function ensureSavedEmbedPdfSelectorForAnnotation(params: {
  annotation: PdfAnnotationObject;
  documentId: string;
  registry: PluginRegistry | null;
  container: HTMLElement | null;
  latestSelectionRef: PdfRendererRef<CachedEmbedPdfTextSelection | null>;
  nativeAnnotationSavePromisesRef: PdfRendererRef<
    Map<string, Promise<PersistedEmbedPdfSelector | null>>
  >;
  context: Pick<PdfRendererContext, "bgModules" | "events" | "globalLogic">;
  resolvedDocument: PdfDocumentRendererProps["resolvedDocument"];
  pendingAnnotationAppearancePatchesRef?: PdfRendererRef<
    Map<string, PendingEmbedPdfAnnotationAppearancePatch>
  >;
}): Promise<PersistedEmbedPdfSelector | null> {
  const contentEntities = {
    ...params.context.globalLogic.state.contentEntities,
    ...params.context.globalLogic.state.contentEntities,
  };
  for (const selectorId of getDirectEmbedPdfSelectorIdCandidates(
    params.annotation,
  )) {
    const cachedSelector = getReferenceableEmbedPdfSelectorById({
      selectorId,
      contentEntities,
    });
    if (cachedSelector) {
      return cachedSelector;
    }

    const fetchedSelector = await fetchSavedEmbedPdfSelectorById({
      selectorId,
      context: params.context,
    });
    if (fetchedSelector) {
      return fetchedSelector;
    }
  }

  const pendingSavePromise = isTextMarkupAnnotation(params.annotation)
    ? (params.nativeAnnotationSavePromisesRef.current.get(
        getEmbedPdfAnnotationSaveKey({
          documentId: params.documentId,
          annotation: params.annotation,
        }),
      ) ?? null)
    : null;
  if (pendingSavePromise) {
    return pendingSavePromise;
  }

  const render = getEmbedPdfCapability<RenderCapability>(
    params.registry,
    "render",
  );
  const selection = getEmbedPdfCapability<SelectionCapability>(
    params.registry,
    "selection",
  );
  const scroll = getEmbedPdfCapability<ScrollCapability>(
    params.registry,
    "scroll",
  );
  const viewport = getEmbedPdfCapability<ViewportCapability>(
    params.registry,
    "viewport",
  );
  const annotationText =
    getPdfAnnotationText(params.annotation) ||
    getEmbedPdfAnnotationTextFromSelectionData({
      annotation: params.annotation,
      documentId: params.documentId,
      cachedSelection: params.latestSelectionRef.current,
    }) ||
    (await getEmbedPdfAnnotationTextFromActiveSelection({
      annotation: params.annotation,
      documentId: params.documentId,
      selection,
    })) ||
    getEmbedPdfAnnotationTextFromDom({
      annotation: params.annotation,
      container: params.container,
      documentId: params.documentId,
      scroll,
      viewport,
    });

  const selector = await saveEmbedPdfPaintedAnnotationSelector({
    annotation: params.annotation,
    render,
    documentId: params.documentId,
    context: params.context,
    resolvedDocument: params.resolvedDocument,
    text: annotationText || undefined,
    allowMemexSelectorId: true,
    getAppearancePatch: () =>
      params.pendingAnnotationAppearancePatchesRef?.current.get(
        getEmbedPdfAnnotationSaveKey({
          documentId: params.documentId,
          annotation: params.annotation,
        }),
      ),
  });
  const annotation = getEmbedPdfCapability<AnnotationCapability>(
    params.registry,
    "annotation",
  );
  if (selector && annotation && isTextMarkupAnnotation(params.annotation)) {
    syncEmbedPdfAnnotationMemexSelectorIds({
      annotation,
      documentId: params.documentId,
      annotations: [params.annotation],
      selectorId: selector.id,
    });
  }

  return selector;
}

export async function saveSelectedEmbedPdfAnnotationAndOpenReference(params: {
  annotation: PdfAnnotationObject;
  documentId: string;
  registry: PluginRegistry | null;
  container: HTMLElement | null;
  latestSelectionRef: PdfRendererRef<CachedEmbedPdfTextSelection | null>;
  nativeAnnotationSavePromisesRef: PdfRendererRef<
    Map<string, Promise<PersistedEmbedPdfSelector | null>>
  >;
  pendingAnnotationAppearancePatchesRef?: PdfRendererRef<
    Map<string, PendingEmbedPdfAnnotationAppearancePatch>
  >;
  pendingPdfImageSelectionsRef?: PdfRendererRef<
    Map<string, PendingEmbedPdfImageSelection>
  >;
  context: Pick<PdfRendererContext, "bgModules" | "events" | "globalLogic">;
  resolvedDocument: PdfDocumentRendererProps["resolvedDocument"];
  event: Parameters<typeof openPdfImageSelectorReference>[0]["event"];
}): Promise<void> {
  params.pendingPdfImageSelectionsRef?.current.delete(params.annotation.id);
  const selector = await ensureSavedEmbedPdfSelectorForAnnotation({
    annotation: params.annotation,
    documentId: params.documentId,
    registry: params.registry,
    container: params.container,
    latestSelectionRef: params.latestSelectionRef,
    nativeAnnotationSavePromisesRef: params.nativeAnnotationSavePromisesRef,
    pendingAnnotationAppearancePatchesRef:
      params.pendingAnnotationAppearancePatchesRef,
    context: params.context,
    resolvedDocument: params.resolvedDocument,
  });

  if (!selector) {
    params.context.events.emitDetached({
      type: "showError",
      errorCategory: "red",
      message: "Failed to save PDF highlight",
    });
    return;
  }

  await openPdfImageSelectorReference({
    selector,
    event: params.event,
    context: params.context,
  });
  params.context.events.emitDetached({
    type: "highlightClicked",
    contentId: selector.id,
  });
}
