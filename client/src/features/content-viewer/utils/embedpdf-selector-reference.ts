import type { JSONContent } from "@tiptap/core";
import { Effect } from "effect";
import type {
  DrawingSelectorEntity,
  ImageSelectorEntity,
  TextSelectorEntity,
} from "@app/common/features/page-interactions/types";
import type { PdfAnnotationObject } from "@embedpdf/models";
import type { AnnotationCapability } from "@embedpdf/react-pdf-viewer";
import type {
  CachedEmbedPdfTextSelection,
  PdfRendererContext,
  PendingEmbedPdfNativeTextSelectionAction,
  PersistedEmbedPdfSelector,
} from "./pdf-renderer-types";
import { getNativePdfTextSelectionFollowUp } from "./embedpdf-text-selection-match";
import { isTextMarkupAnnotation } from "./embedpdf-annotation-kinds";
import { syncEmbedPdfAnnotationMemexSelectorIds } from "./embedpdf-annotation-updates";

const attempt = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error) => error });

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

export function savePdfSelectorReferenceAnnotation(params: {
  selector: PersistedEmbedPdfSelector;
  context: Pick<PdfRendererContext, "globalLogic">;
  isSameAccount: () => boolean;
}): Effect.Effect<void, unknown> {
  const { selector } = params;
  const { globalLogic } = params.context;
  return Effect.gen(function* () {
    const noteId = yield* attempt(() =>
      globalLogic.generateContentId("annotation"),
    );
    // The next account does not get a note of the previous one.
    if (!params.isSameAccount()) return;
    yield* attempt(() =>
      globalLogic.saveNoteToPage(
        buildPdfTextSelectionReferenceNote(selector.id),
        selector.target_id,
        noteId,
        false,
      ),
    );
  });
}

/** Adds the highlight where the reader asked for it, or saves it in a new note. */
export function openPdfImageSelectorReference(params: {
  selector: ImageSelectorEntity | DrawingSelectorEntity | TextSelectorEntity;
  event: {
    openEditor?: boolean;
    addToActiveEditor?: boolean;
    addToAi?: boolean;
    shiftKey?: boolean;
  };
  context: Pick<PdfRendererContext, "events" | "globalLogic">;
  isSameAccount: () => boolean;
}): Effect.Effect<void, unknown> {
  return Effect.suspend(() => {
    if (!params.isSameAccount() || requestSelectorReference(params)) {
      return Effect.void;
    }
    return savePdfSelectorReferenceAnnotation(params);
  });
}

/** Returns false when the reader chose no destination. */
function requestSelectorReference(
  params: Omit<
    Parameters<typeof openPdfImageSelectorReference>[0],
    "isSameAccount"
  >,
): boolean {
  if (params.event.addToActiveEditor === true) {
    params.context.events.emitDetached({
      type: "selectorReferenceAddRequested",
      selectorId: params.selector.id,
      routing: "last-active-editor",
      ...(params.event.shiftKey !== undefined
        ? { shiftKey: params.event.shiftKey }
        : {}),
    });
    return true;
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
    return true;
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
    return true;
  }

  return false;
}

export function finalizeSavedEmbedPdfAnnotationSelector(params: {
  selector: PersistedEmbedPdfSelector | null;
  annotation: PdfAnnotationObject;
  annotationCapability: Pick<AnnotationCapability, "forDocument"> | null;
  documentId: string;
  pendingAction: PendingEmbedPdfNativeTextSelectionAction | null;
  cachedSelection: CachedEmbedPdfTextSelection | null;
  context: Pick<PdfRendererContext, "events" | "globalLogic">;
  nativeEventType: string;
  skipReferenceAnnotationSave?: boolean;
  isSameAccount: () => boolean;
}): Effect.Effect<
  ReturnType<typeof getNativePdfTextSelectionFollowUp>,
  unknown
> {
  return Effect.gen(function* () {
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
      yield* openPdfImageSelectorReference({
        selector: params.selector,
        event: params.pendingAction!,
        context: params.context,
        isSameAccount: params.isSameAccount,
      });
      return followUp;
    }

    if (
      params.skipReferenceAnnotationSave !== true &&
      params.nativeEventType === "create" &&
      params.selector.selector_type === "text_selector" &&
      isTextMarkupAnnotation(params.annotation)
    ) {
      yield* savePdfSelectorReferenceAnnotation({
        selector: params.selector,
        context: params.context,
        isSameAccount: params.isSameAccount,
      });
    }

    return followUp;
  });
}
