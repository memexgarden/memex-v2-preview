import { trackAccount } from "@/features/core/utils/track-account";
import type { PdfAnnotationObject } from "@embedpdf/models";
import { Cause, Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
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
import { isLoggedDefect } from "@/features/core/utils/selector-write-order";

const attempt = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error) => error });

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

export function fetchSavedEmbedPdfSelectorById(params: {
  selectorId: string;
  context: Pick<PdfRendererContext, "bgModules" | "globalLogic">;
}): Effect.Effect<PersistedEmbedPdfSelector | null, unknown> {
  const { bgModules, globalLogic } = params.context;
  return Effect.gen(function* () {
    const isSameAccount = trackAccount(() => globalLogic.state);
    const fetchedEntities = yield* attempt(() =>
      bgModules.pageInteractions.getContentEntities({
        contentIds: [params.selectorId],
      }),
    );
    // The cache belongs to the account that is signed in now.
    if (!isSameAccount()) return null;
    if (fetchedEntities.length > 0) {
      globalLogic.addContentEntitiesToCache(fetchedEntities);
    }

    const selector = fetchedEntities.find(
      (entity): entity is PersistedEmbedPdfSelector =>
        isEmbedPdfReferenceableSelector(entity) &&
        entity.id === params.selectorId,
    );
    return selector ?? null;
  });
}

function ensureSavedEmbedPdfSelectorForAnnotation(params: {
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
  isSameAccount: () => boolean;
}): Effect.Effect<PersistedEmbedPdfSelector | null, unknown> {
  return Effect.gen(function* () {
    const { contentEntities } = params.context.globalLogic.state;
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

      const fetchedSelector = yield* fetchSavedEmbedPdfSelectorById({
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
      return yield* attempt(() => pendingSavePromise);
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
      (yield* getEmbedPdfAnnotationTextFromActiveSelection({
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

    // The save belongs to the account that is signed in when it starts.
    if (!params.isSameAccount()) return null;
    const selector = yield* attempt(() =>
      saveEmbedPdfPaintedAnnotationSelector({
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
      }),
    );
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
  });
}

/** The reader asked for this save, so it also finishes after the viewer closes. */
export function saveSelectedEmbedPdfAnnotationAndOpenReference(params: {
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
  context: Pick<
    PdfRendererContext,
    "bgModules" | "events" | "globalLogic" | "services"
  >;
  resolvedDocument: PdfDocumentRendererProps["resolvedDocument"];
  event: Parameters<typeof openPdfImageSelectorReference>[0]["event"];
}): Promise<void> {
  const { context } = params;
  const isSameAccount = trackAccount(() => context.globalLogic.state);
  const showFailure = () =>
    context.events.emitDetached({
      type: "showError",
      errorCategory: "red",
      message: "Failed to save PDF highlight",
    });
  return runBoundaryEffect(
    Effect.gen(function* () {
      params.pendingPdfImageSelectionsRef?.current.delete(params.annotation.id);
      const selector = yield* ensureSavedEmbedPdfSelectorForAnnotation({
        ...params,
        isSameAccount,
      });
      if (!isSameAccount()) return;
      if (!selector) {
        showFailure();
        return;
      }

      yield* openPdfImageSelectorReference({
        selector,
        event: params.event,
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
              "Failed to save PDF annotation selector",
              { error },
            );
          }
          if (isSameAccount()) showFailure();
        }),
      ),
    ),
  );
}
