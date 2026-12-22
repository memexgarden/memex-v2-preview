import type { JSONContent } from "@tiptap/core";
import type {
  DrawingSelectorEntity,
  ImageSelectorEntity,
  TextSelectorEntity,
} from "@app/common/features/page-interactions/types";
import type { PdfAnnotationObject } from "@embedpdf/models";
import type {
  AnnotationCapability,
  SelectionCapability,
} from "@embedpdf/react-pdf-viewer";
import type {
  CachedEmbedPdfTextSelection,
  PdfRendererContext,
  PendingEmbedPdfNativeTextSelectionAction,
  PersistedEmbedPdfSelector,
} from "./pdf-renderer-types";
import { getNativePdfTextSelectionFollowUp } from "./embedpdf-text-selection-match";
import { isTextMarkupAnnotation } from "./embedpdf-annotation-kinds";
import { syncEmbedPdfAnnotationMemexSelectorIds } from "./embedpdf-annotation-updates";

function buildPdfTextSelectionReferenceNote(selectorId: string): JSONContent {
  return {
    type: "doc",
    content: [
      {
        type: "memex-reference",
        attrs: {
          contentId: selectorId,
        },
      },
    ],
  };
}

export async function savePdfSelectorReferenceAnnotation(params: {
  selector: PersistedEmbedPdfSelector;
  context: Pick<PdfRendererContext, "globalLogic">;
}): Promise<void> {
  const noteId =
    await params.context.globalLogic.generateContentId("annotation");
  await params.context.globalLogic.saveNoteToPage(
    buildPdfTextSelectionReferenceNote(params.selector.id),
    params.selector.target_id,
    noteId,
    false,
  );
}

export async function openPdfImageSelectorReference(params: {
  selector: ImageSelectorEntity | DrawingSelectorEntity | TextSelectorEntity;
  event: {
    openEditor?: boolean;
    addToActiveEditor?: boolean;
    addToAi?: boolean;
    shiftKey?: boolean;
  };
  context: Pick<PdfRendererContext, "events" | "globalLogic">;
}): Promise<void> {
  if (params.event.addToActiveEditor === true) {
    params.context.events.emitDetached({
      type: "selectorReferenceAddRequested",
      selectorId: params.selector.id,
      routing: "last-active-editor",
      ...(params.event.shiftKey !== undefined
        ? { shiftKey: params.event.shiftKey }
        : {}),
    });
    return;
  }

  if (params.event.addToAi) {
    params.context.events.emitDetached({
      type: "sidebarOpen",
      tab: "summarize",
      selectorReferenceRouting: "last-active-editor",
      initEditor: {
        "memex-reference": {
          contentId: params.selector.id,
        },
      },
    });
    return;
  }

  if (params.event.openEditor) {
    params.context.events.emitDetached({
      type: "selectorReferenceAddRequested",
      selectorId: params.selector.id,
      routing: "new-note",
      ...(params.event.shiftKey !== undefined
        ? { shiftKey: params.event.shiftKey }
        : {}),
    });
    return;
  }

  await savePdfSelectorReferenceAnnotation({
    selector: params.selector,
    context: params.context,
  });
}

export async function finalizeSavedEmbedPdfAnnotationSelector(params: {
  selector: PersistedEmbedPdfSelector | null;
  annotation: PdfAnnotationObject;
  annotationCapability: Pick<AnnotationCapability, "forDocument"> | null;
  documentId: string;
  pendingAction: PendingEmbedPdfNativeTextSelectionAction | null;
  cachedSelection: CachedEmbedPdfTextSelection | null;
  context: Pick<PdfRendererContext, "events" | "globalLogic">;
  nativeEventType: string;
  skipReferenceAnnotationSave?: boolean;
}): Promise<ReturnType<typeof getNativePdfTextSelectionFollowUp>> {
  if (
    params.selector &&
    params.annotationCapability &&
    isTextMarkupAnnotation(params.annotation)
  ) {
    syncEmbedPdfAnnotationMemexSelectorIds({
      annotation: params.annotationCapability,
      documentId: params.documentId,
      annotations: [params.annotation],
      selectorId: params.selector.id,
    });
  }

  const followUp = getNativePdfTextSelectionFollowUp({
    selector: params.selector,
    annotation: params.annotation,
    documentId: params.documentId,
    pendingAction: params.pendingAction,
    cachedSelection: params.cachedSelection,
  });

  if (!params.selector) {
    return followUp;
  }

  if (followUp.followUp === "reference") {
    await openPdfImageSelectorReference({
      selector: params.selector,
      event: params.pendingAction!,
      context: params.context,
    });
    return followUp;
  }

  if (
    params.skipReferenceAnnotationSave !== true &&
    params.nativeEventType === "create" &&
    params.selector.selector_type === "text_selector" &&
    isTextMarkupAnnotation(params.annotation)
  ) {
    await savePdfSelectorReferenceAnnotation({
      selector: params.selector,
      context: params.context,
    });
  }

  return followUp;
}

export async function finalizeEmbedPdfTextSelectionCreation(params: {
  selection: Pick<SelectionCapability, "forDocument">;
  documentId: string;
  selector: TextSelectorEntity;
  event: {
    openEditor?: boolean;
    addToActiveEditor?: boolean;
    addToAi?: boolean;
    shiftKey?: boolean;
  };
  context: Pick<PdfRendererContext, "events" | "globalLogic">;
}): Promise<void> {
  const clearSelection = () =>
    params.selection.forDocument(params.documentId).clear();

  if (params.event.addToActiveEditor === true) {
    params.context.events.emitDetached({
      type: "selectorReferenceAddRequested",
      selectorId: params.selector.id,
      routing: "last-active-editor",
      ...(params.event.shiftKey !== undefined
        ? { shiftKey: params.event.shiftKey }
        : {}),
    });
    clearSelection();
    return;
  }

  if (params.event.addToAi) {
    params.context.events.emitDetached({
      type: "sidebarOpen",
      tab: "summarize",
      selectorReferenceRouting: "last-active-editor",
      initEditor: {
        "memex-reference": {
          contentId: params.selector.id,
        },
      },
    });
    clearSelection();
    return;
  }

  if (params.event.openEditor) {
    params.context.events.emitDetached({
      type: "selectorReferenceAddRequested",
      selectorId: params.selector.id,
      routing: "new-note",
      ...(params.event.shiftKey !== undefined
        ? { shiftKey: params.event.shiftKey }
        : {}),
    });
    clearSelection();
    return;
  }

  clearSelection();

  await savePdfSelectorReferenceAnnotation({
    selector: params.selector,
    context: params.context,
  });
}
