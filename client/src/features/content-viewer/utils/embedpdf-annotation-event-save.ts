import { trackAccount } from "@/features/core/utils/track-account";
import { Cause, Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type {
  AnnotationCapability,
  AnnotationEvent,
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
  PendingEmbedPdfNativeTextSelectionAction,
  PersistedEmbedPdfSelector,
} from "./pdf-renderer-types";
import {
  cacheEmbedPdfSelectorReference,
  saveEmbedPdfPaintedAnnotationSelector,
  shouldConfirmEmbedPdfAnnotationBeforePersistence,
  shouldPersistEmbedPdfAnnotationEvent,
} from "./embedpdf-selector-save";
import { updatePendingEmbedPdfImageSelection } from "./embedpdf-pending-image-selections";
import { getEmbedPdfAnnotationClientRect } from "./embedpdf-client-rects";
import { isTextMarkupAnnotation } from "./embedpdf-annotation-kinds";
import {
  getEmbedPdfAnnotationTextFromActiveSelection,
  getEmbedPdfAnnotationTextFromDom,
  getEmbedPdfAnnotationTextFromSelectionData,
  getPdfAnnotationText,
} from "./embedpdf-annotation-text";
import {
  finalizeSavedEmbedPdfAnnotationSelector,
  savePdfSelectorReferenceAnnotation,
} from "./embedpdf-selector-reference";
import { reportPdfViewerError } from "./pdf-viewer-error-report";
import { isLoggedDefect } from "@/features/core/utils/selector-write-order";

/** Saves the selector of an annotation that was created or changed in EmbedPDF. */

const attempt = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error) => error });

export function saveSelectorOfEmbedPdfAnnotationEvent(params: {
  event: Extract<AnnotationEvent, { type: "create" | "update" }>;
  annotation: AnnotationCapability;
  selection: SelectionCapability | null;
  render: RenderCapability | null;
  scroll: ScrollCapability | null;
  viewport: ViewportCapability | null;
  containerRef: PdfRendererRef<HTMLDivElement | null>;
  context: Pick<
    PdfRendererContext,
    "bgModules" | "events" | "globalLogic" | "services"
  >;
  resolvedDocument: PdfDocumentRendererProps["resolvedDocument"];
  pdfConfirmTextMarkupAnnotations: boolean | undefined;
  finalizedNativeSelectionActions: WeakSet<PendingEmbedPdfNativeTextSelectionAction>;
  nativeAnnotationSaveIdsRef: PdfRendererRef<Set<string>>;
  nativeAnnotationSavePromisesRef: PdfRendererRef<
    Map<string, Promise<PersistedEmbedPdfSelector | null>>
  >;
  pendingAnnotationAppearancePatchesRef: PdfRendererRef<
    Map<string, PendingEmbedPdfAnnotationAppearancePatch>
  >;
  latestPdfTextSelectionRef: PdfRendererRef<CachedEmbedPdfTextSelection | null>;
  pendingPdfImageSelectionsRef: PdfRendererRef<
    Map<string, PendingEmbedPdfImageSelection>
  >;
  pendingNativePdfTextSelectionActionRef: PdfRendererRef<PendingEmbedPdfNativeTextSelectionAction | null>;
  clearPendingNativePdfTextSelectionAction: () => void;
}): void {
  const {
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
    clearPendingNativePdfTextSelectionAction,
  } = params;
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
  const isSameAccount = trackAccount(() => context.globalLogic.state);
  const save = Effect.gen(function* () {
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
      (yield* getEmbedPdfAnnotationTextFromActiveSelection({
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
    // The save belongs to the account that is signed in when it starts.
    if (!isSameAccount()) {
      return { selector: null, didCreateOptimisticReferenceAnnotation };
    }
    const selector = yield* attempt(() =>
      saveEmbedPdfPaintedAnnotationSelector({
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
          ? ({ selector, imageEntity }) =>
              Effect.suspend(() => {
                didCreateOptimisticReferenceAnnotation = true;
                cacheEmbedPdfSelectorReference({
                  selector,
                  imageEntity,
                  context,
                });
                return savePdfSelectorReferenceAnnotation({
                  selector,
                  context,
                  isSameAccount,
                });
              })
          : undefined,
      }),
    );

    return { selector, didCreateOptimisticReferenceAnnotation };
  });
  // A color change of the new annotation waits for this Promise.
  const savePromise = runBoundaryEffect(save);
  const selectorSavePromise = savePromise.then(({ selector }) => selector);
  nativeAnnotationSavePromisesRef.current.set(saveKey, selectorSavePromise);
  void selectorSavePromise.catch(() => undefined);
  void runBoundaryEffect(
    Effect.gen(function* () {
      const result = yield* attempt(() => savePromise);
      let action: PendingEmbedPdfNativeTextSelectionAction | null = null;
      if (
        result.selector &&
        pendingAction &&
        !finalizedNativeSelectionActions.has(pendingAction)
      ) {
        finalizedNativeSelectionActions.add(pendingAction);
        action = pendingAction;
      }
      const followUp = yield* finalizeSavedEmbedPdfAnnotationSelector({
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
        isSameAccount,
      });
      if (
        followUp.shouldClearPendingAction &&
        pendingNativePdfTextSelectionActionRef.current === action
      ) {
        clearPendingNativePdfTextSelectionAction();
      }
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.sync(() => {
          const error = Cause.squash(cause);
          if (
            pendingNativePdfTextSelectionActionRef.current === pendingAction
          ) {
            clearPendingNativePdfTextSelectionAction();
          }
          if (!isLoggedDefect(error)) {
            context.services.logger.error(
              "Failed to save PDF annotation selector",
              { error },
            );
          }
          // The next account does not see a failure of the previous one.
          if (!isSameAccount()) return;
          reportPdfViewerError({
            context,
            error,
            operation: "pdf-viewer:save-annotation-selector",
            message: "Failed to save PDF annotation",
          });
        }),
      ),
      Effect.ensuring(
        Effect.sync(() => {
          nativeAnnotationSaveIdsRef.current.delete(saveKey);
          nativeAnnotationSavePromisesRef.current.delete(saveKey);
          pendingAnnotationAppearancePatchesRef.current.delete(saveKey);
        }),
      ),
    ),
  );
}
