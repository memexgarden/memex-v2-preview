import type {
  AnnotationCapability,
  DocumentManagerCapability,
  PluginRegistry,
} from "@embedpdf/react-pdf-viewer";
import type { CommandsCapability } from "@embedpdf/plugin-commands";
import {
  getEmbedPdfActiveDocumentId,
  getEmbedPdfCapability,
} from "./embedpdf-capabilities";
import { findEmbedPdfAnnotationForSelector } from "./embedpdf-selector-scroll";
import type {
  PdfRendererContext,
  PdfRendererRef,
  PendingEmbedPdfImageSelection,
} from "./pdf-renderer-types";
import { dismissPendingEmbedPdfImageSelections } from "./embedpdf-pending-image-selections";
import { hasSelectedEmbedPdfAnnotations } from "./embedpdf-selected-annotation";

const PDF_NATIVE_ANNOTATION_DELETE_COMMAND_IDS = {
  single: "annotation:delete-selected",
  multiple: "annotation:delete-all-selected",
} as const;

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

export function handlePdfKeyDown(params: {
  context: Pick<PdfRendererContext, "events">;
  registryRef: PdfRendererRef<PluginRegistry | null>;
  pendingPdfImageSelectionsRef: PdfRendererRef<
    Map<string, PendingEmbedPdfImageSelection>
  >;
  event: KeyboardEvent;
}): void {
  const { context, registryRef, pendingPdfImageSelectionsRef, event } = params;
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
