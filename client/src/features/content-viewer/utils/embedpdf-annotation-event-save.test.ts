// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { AnnotationCapability } from "@embedpdf/react-pdf-viewer";
import { saveSelectorOfEmbedPdfAnnotationEvent } from "./embedpdf-annotation-event-save";
import type { PendingEmbedPdfNativeTextSelectionAction } from "./pdf-renderer-types";
import {
  createAnnotationScope,
  createReaderContext,
  createResolvedDocument,
  DOCUMENT_ID,
  highlightAnnotation,
  rectangleAnnotation,
  SELECTOR_ID,
} from "./test-fixtures/embedpdf-fakes";

type SaveParams = Parameters<typeof saveSelectorOfEmbedPdfAnnotationEvent>[0];

const SAVE_KEY = `${DOCUMENT_ID}:${SELECTOR_ID}`;

function setup(params: {
  annotation?: ReturnType<typeof highlightAnnotation>;
  pendingAction?: PendingEmbedPdfNativeTextSelectionAction;
  saveContentEntity?: (data: ContentEntity) => Promise<ContentEntity>;
  confirmTextMarkup?: boolean;
}) {
  const saves: ContentEntity[] = [];
  const reader = createReaderContext({
    pageInteractions: {
      saveContentEntity: async ({ data }: { data: ContentEntity }) => {
        saves.push(data);
        return (await params.saveContentEntity?.(data)) ?? data;
      },
    },
  });
  const annotation =
    params.annotation ?? highlightAnnotation({ contents: "Attention" });
  const document = createAnnotationScope([annotation]);
  const pendingActionRef: SaveParams["pendingNativePdfTextSelectionActionRef"] =
    { current: params.pendingAction ?? null };
  const saveIds = { current: new Set<string>() };
  const savePromises: SaveParams["nativeAnnotationSavePromisesRef"] = {
    current: new Map(),
  };
  const patches: SaveParams["pendingAnnotationAppearancePatchesRef"] = {
    current: new Map(),
  };
  const pendingSelections: SaveParams["pendingPdfImageSelectionsRef"] = {
    current: new Map(),
  };
  const finalizedNativeSelectionActions: SaveParams["finalizedNativeSelectionActions"] =
    new WeakSet();
  const send = (type: "create" | "update" = "create", committed = true) =>
    saveSelectorOfEmbedPdfAnnotationEvent({
      event: {
        type,
        committed,
        annotation,
        documentId: DOCUMENT_ID,
      } as unknown as SaveParams["event"],
      annotation: {
        forDocument: () => document.scope,
      } as unknown as AnnotationCapability,
      selection: null,
      render: null,
      scroll: null,
      viewport: null,
      containerRef: { current: null },
      context: reader.context,
      resolvedDocument: createResolvedDocument(),
      pdfConfirmTextMarkupAnnotations: params.confirmTextMarkup,
      finalizedNativeSelectionActions,
      nativeAnnotationSaveIdsRef: saveIds,
      nativeAnnotationSavePromisesRef: savePromises,
      pendingAnnotationAppearancePatchesRef: patches,
      latestPdfTextSelectionRef: { current: null },
      pendingPdfImageSelectionsRef: pendingSelections,
      pendingNativePdfTextSelectionActionRef: pendingActionRef,
      clearPendingNativePdfTextSelectionAction: () => {
        pendingActionRef.current = null;
      },
    });
  return {
    ...reader,
    saves,
    document,
    pendingActionRef,
    saveIds,
    savePromises,
    patches,
    pendingSelections,
    send,
    settled: () => vi.waitFor(() => expect(saveIds.current.size).toBe(0)),
  };
}

it("saves a new highlight one time while its first save runs, in one own note", async () => {
  const test = setup({});
  test.patches.current.set(SAVE_KEY, { color: "#A7FBB2" });
  test.send();
  test.send();
  expect(test.savePromises.current.has(SAVE_KEY)).toBe(true);
  await expect(test.savePromises.current.get(SAVE_KEY)).resolves.toMatchObject({
    id: SELECTOR_ID,
    quote: "Attention",
    color: 2,
  });
  await test.settled();
  expect(test.savedNotes).toHaveLength(1);
  expect(test.savedNotes[0].content).toMatchObject({
    content: [{ type: "memex-reference", attrs: { contentId: SELECTOR_ID } }],
  });
  expect(test.document.annotation(SELECTOR_ID).custom).toMatchObject({
    memexSelectorId: SELECTOR_ID,
  });
  expect(test.savePromises.current.size).toBe(0);
  expect(test.patches.current.size).toBe(0);
});

it("opens what the reader asked for after the save, instead of a new note", async () => {
  const test = setup({
    pendingAction: {
      selectionId: "selection-1",
      documentId: DOCUMENT_ID,
      openEditor: true,
    },
  });
  test.send();
  await test.settled();
  expect(test.saves.map((entity) => entity.id)).toEqual([SELECTOR_ID]);
  expect(test.emitted).toContainEqual({
    type: "selectorReferenceAddRequested",
    selectorId: SELECTOR_ID,
    routing: "new-note",
  });
  expect(test.savedNotes).toEqual([]);
  expect(test.pendingActionRef.current).toBeNull();
});

it("shows a failed save, forgets the requested action and permits a new save", async () => {
  let online = false;
  const test = setup({
    pendingAction: {
      selectionId: "selection-1",
      documentId: DOCUMENT_ID,
      openEditor: true,
    },
    saveContentEntity: async (data) => {
      if (!online) {
        throw new Error("offline");
      }
      return data;
    },
  });
  test.send();
  await test.settled();
  expect(test.capturedErrors.map((event) => event.options)).toEqual([
    { context: "pdf-viewer:save-annotation-selector", errorClass: "red" },
  ]);
  expect(test.emitted.map((event) => event.type)).toEqual(["showError"]);
  expect(test.pendingActionRef.current).toBeNull();
  online = true;
  test.send("update");
  await test.settled();
  expect(test.saves).toHaveLength(2);
  expect(test.state.contentEntities[SELECTOR_ID]).toBeDefined();
});

it("holds a new rectangle until the reader confirms it", () => {
  const test = setup({ annotation: rectangleAnnotation() });
  test.send();
  expect([...test.pendingSelections.current.keys()]).toEqual([SELECTOR_ID]);
  expect(test.saves).toEqual([]);
  expect(test.savePromises.current.size).toBe(0);
});

it("does not save a change that EmbedPDF has not committed", () => {
  const test = setup({});
  test.send("create", false);
  expect(test.saves).toEqual([]);
  expect(test.saveIds.current.size).toBe(0);
});
