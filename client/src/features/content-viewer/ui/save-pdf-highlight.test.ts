import type { AnnotationCapability } from "@embedpdf/react-pdf-viewer";
import { expect, it, vi } from "vitest";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import {
  holdCloudCalls,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { saveSelectorOfEmbedPdfAnnotationEvent } from "../utils/embedpdf-annotation-event-save";
import { saveSelectedEmbedPdfAnnotationAndOpenReference } from "../utils/embedpdf-saved-selector";
import { saveEmbedPdfPaintedAnnotationSelector } from "../utils/embedpdf-selector-save";
import type { PdfRendererContext } from "../utils/pdf-renderer-types";
import {
  createAnnotationScope,
  createResolvedDocument,
  DOCUMENT_ID,
  highlightAnnotation,
  rectangleAnnotation,
} from "../utils/test-fixtures/embedpdf-fakes";

type EventSaveParams = Parameters<
  typeof saveSelectorOfEmbedPdfAnnotationEvent
>[0];

/** An open PDF in the real app with its background. Only the PDF engine and the cloud are doubles. */
async function openPdf() {
  const app = await setupSharedReadApp();
  const { bgModules, cloud, globalLogic } = app;
  const saves = holdCloudCalls(cloud, "save-content-entity");
  const messages: ExtUIEvent[] = [];
  globalLogic.events.listen((event) => {
    if (event.type === "showError") messages.push(event);
  });
  const resolvedDocument = createResolvedDocument();
  globalLogic.addContentEntitiesToCache([resolvedDocument.entity]);
  return {
    ...app,
    messages,
    resolvedDocument,
    saves,
    context: {
      bgModules,
      events: globalLogic.events,
      globalLogic,
      services: app.uiServices,
    } as unknown as PdfRendererContext,
    signInOtherAccount: async () => {
      await app.switchTo(app.second);
      globalLogic.acceptAuthenticatedUser(app.secondUser);
    },
  };
}

type OpenPdf = Awaited<ReturnType<typeof openPdf>>;

/** The reader draws a highlight, and the viewer saves it. */
function createHighlight({ context, resolvedDocument }: OpenPdf) {
  const annotation = highlightAnnotation({
    id: crypto.randomUUID(),
    contents: "Attention",
  });
  const saveIds: EventSaveParams["nativeAnnotationSaveIdsRef"] = {
    current: new Set(),
  };
  saveSelectorOfEmbedPdfAnnotationEvent({
    event: {
      type: "create",
      committed: true,
      annotation,
      documentId: DOCUMENT_ID,
    } as EventSaveParams["event"],
    annotation: {
      forDocument: () => createAnnotationScope([annotation]).scope,
    } as unknown as AnnotationCapability,
    selection: null,
    render: null,
    scroll: null,
    viewport: null,
    containerRef: { current: null },
    context,
    resolvedDocument: resolvedDocument,
    pdfConfirmTextMarkupAnnotations: undefined,
    finalizedNativeSelectionActions: new WeakSet(),
    nativeAnnotationSaveIdsRef: saveIds,
    nativeAnnotationSavePromisesRef: { current: new Map() },
    pendingAnnotationAppearancePatchesRef: { current: new Map() },
    latestPdfTextSelectionRef: { current: null },
    pendingPdfImageSelectionsRef: { current: new Map() },
    pendingNativePdfTextSelectionActionRef: { current: null },
    clearPendingNativePdfTextSelectionAction: () => undefined,
  });
  return { saveIds };
}

it("does not save the note of a new highlight for the next account", async () => {
  const app = await openPdf();
  const { context, globalLogic } = app;
  const reached = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const { generateContentId } = globalLogic;
  globalLogic.generateContentId = async (...params) => {
    reached.resolve();
    await release.promise;
    return generateContentId(...params);
  };
  const { saveIds } = createHighlight(app);
  await reached.promise;
  await app.signInOtherAccount();
  release.resolve();

  await vi.waitFor(() => expect(saveIds.current.size).toBe(0));
  expect(app.saves.calls).toEqual([]);
  expect(app.messages).toEqual([]);
}, 30_000);

it("does not save a confirmed highlight for the account that signs in during its lookup", async () => {
  const app = await openPdf();
  const lookup = app.holdNext("get_content_entities");
  const saving = saveSelectedEmbedPdfAnnotationAndOpenReference({
    annotation: highlightAnnotation({ id: crypto.randomUUID() }),
    documentId: DOCUMENT_ID,
    registry: null,
    container: null,
    latestSelectionRef: { current: null },
    nativeAnnotationSavePromisesRef: { current: new Map() },
    context: app.context,
    resolvedDocument: app.resolvedDocument,
    event: { openEditor: true },
  });
  await lookup.reached;
  await app.signInOtherAccount();
  lookup.release();
  await saving;

  expect(app.saves.calls).toEqual([]);
  expect(app.messages).toEqual([]);
}, 30_000);

it("does not upload the image of a highlight for the next account", async () => {
  const app = await openPdf();
  const uploads = holdCloudCalls(app.cloud, "upload-image");
  const reached = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  vi.stubGlobal(
    "Image",
    class {
      naturalWidth = 1;
      naturalHeight = 1;
      onload: (() => void) | null = null;
      set src(_value: string) {
        queueMicrotask(() => this.onload?.());
      }
    },
  );
  const image = Object.assign(new Blob([], { type: "image/png" }), {
    arrayBuffer: async () => {
      reached.resolve();
      await release.promise;
      return new Uint8Array([137, 80, 78, 71]).buffer;
    },
  });
  const saving = saveEmbedPdfPaintedAnnotationSelector({
    annotation: rectangleAnnotation({ id: crypto.randomUUID() }),
    render: {
      forDocument: () => ({
        renderPageRect: () => ({
          wait: (resolve: (blob: Blob) => void) => resolve(image),
        }),
      }),
    } as never,
    documentId: DOCUMENT_ID,
    context: app.context,
    resolvedDocument: app.resolvedDocument,
  });
  await reached.promise;
  await app.signInOtherAccount();
  release.resolve();

  await expect(saving).rejects.toThrow("Your account changed.");
  expect(uploads.calls).toEqual([]);
  expect(app.saves.calls).toEqual([]);
  expect(app.messages).toEqual([]);
}, 30_000);

it("reports a defect in the save of a new highlight one time", async () => {
  const app = await openPdf();
  const { globalLogic } = app;
  const defect = new Error("Internal detail");
  vi.spyOn(globalLogic, "addContentEntitiesToCache").mockImplementationOnce(
    () => {
      throw defect;
    },
  );

  const { saveIds } = createHighlight(app);

  await vi.waitFor(() => expect(saveIds.current.size).toBe(0));
  expect(app.logger.entries.map((entry) => entry.fields?.error)).toEqual([
    defect,
  ]);
  expect(app.capturedErrors).toEqual([]);
  expect(app.messages).toEqual([
    {
      type: "showError",
      errorCategory: "red",
      message: "Failed to save PDF annotation",
    },
  ]);
}, 30_000);
