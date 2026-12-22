// @vitest-environment jsdom
import { expect, it } from "vitest";
import {
  dismissPendingEmbedPdfImageSelections,
  dismissPendingEmbedPdfImageSelectionsAfterNativeDeselection,
  markPdfImageSelectionSaved,
  markPdfImageSelectionSaveFailed,
  updatePendingEmbedPdfImageSelection,
} from "./embedpdf-pending-image-selections";
import {
  createAnnotationScope,
  createReaderContext,
  DOCUMENT_ID,
  rectangleAnnotation,
  SELECTOR_ID,
} from "./test-fixtures/embedpdf-fakes";

type PendingSelections = Parameters<
  typeof updatePendingEmbedPdfImageSelection
>[0]["pendingSelections"];

function setup() {
  const document = createAnnotationScope([rectangleAnnotation()]);
  const reader = createReaderContext();
  const pendingSelections: PendingSelections = new Map();
  const update = () =>
    updatePendingEmbedPdfImageSelection({
      pendingSelections,
      annotation: rectangleAnnotation(),
      documentId: DOCUMENT_ID,
      annotationScope: document.scope,
      rect: {
        x: 1,
        y: 2,
        left: 1,
        top: 2,
        right: 11,
        bottom: 12,
        width: 10,
        height: 10,
      },
      container: null,
      scroll: null,
      viewport: null,
      context: reader.context,
    });
  const changeNativeSelection = (selectedUids: string[]) =>
    dismissPendingEmbedPdfImageSelectionsAfterNativeDeselection({
      pendingSelections,
      selectedUids,
      annotation: { forDocument: () => document.scope },
      documentId: DOCUMENT_ID,
      events: reader.context.events,
    });
  return { document, reader, pendingSelections, update, changeNativeSelection };
}

it("starts a selection, selects its annotation, and then reports moves", () => {
  const { document, reader, update } = setup();
  update();
  expect(document.selectedIds()).toEqual([SELECTOR_ID]);
  update();
  expect(reader.emitted.map((event) => event.type)).toEqual([
    "pdfImageSelectionStarted",
    "pdfImageSelectionMoved",
  ]);
});

it("drops a pending selection only after EmbedPDF selected and deselected it", () => {
  const { document, reader, pendingSelections, update, changeNativeSelection } =
    setup();
  update();
  changeNativeSelection([]);
  expect(pendingSelections.size).toBe(1);

  changeNativeSelection([SELECTOR_ID]);
  changeNativeSelection([]);
  expect(pendingSelections.size).toBe(0);
  expect(document.ids()).toEqual([]);
  expect(reader.emitted.at(-1)).toEqual({
    type: "pdfImageSelectionDismissed",
    selectionId: SELECTOR_ID,
  });
});

it("asks for the dismissal of each pending selection", () => {
  const { reader, pendingSelections, update } = setup();
  const dismiss = () =>
    dismissPendingEmbedPdfImageSelections({
      pendingSelections,
      events: reader.context.events,
    });
  expect(dismiss()).toBe(false);
  update();
  expect(dismiss()).toBe(true);
  expect(reader.emitted.at(-1)).toEqual({
    type: "pdfImageSelectionDismissed",
    selectionId: SELECTOR_ID,
  });
});

it("marks the element of a saved and of a failed selection", () => {
  const targetElement = document.createElement("div");
  targetElement.dataset.pendingSelectionId = "pending";
  let cleaned = 0;
  markPdfImageSelectionSaveFailed({ targetElement });
  expect(targetElement.dataset.saveState).toBe("error");
  markPdfImageSelectionSaved(
    { targetElement, cleanup: () => (cleaned += 1) },
    SELECTOR_ID,
  );
  expect({ ...targetElement.dataset }).toEqual({ selectorId: SELECTOR_ID });
  expect(cleaned).toBe(1);
});
