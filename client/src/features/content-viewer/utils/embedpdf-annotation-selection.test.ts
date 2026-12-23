// @vitest-environment jsdom
import { expect, it } from "vitest";
import type { AnnotationCapability } from "@embedpdf/react-pdf-viewer";
import { syncEmbedPdfAnnotationSelection } from "./embedpdf-annotation-selection";
import {
  createAnnotationScope,
  createDocumentManager,
  createReaderContext,
  DOCUMENT_ID,
  highlightAnnotation,
  rectangleAnnotation,
  SELECTOR_ID,
  textSelector,
} from "./test-fixtures/embedpdf-fakes";

type SyncParams = Parameters<typeof syncEmbedPdfAnnotationSelection>[0];

const PENDING_ID = "pending-rectangle";

function setup() {
  const rectangle = rectangleAnnotation({ id: PENDING_ID });
  const document = createAnnotationScope([highlightAnnotation(), rectangle]);
  const reader = createReaderContext({ contentEntities: [textSelector()] });
  const previousKey: SyncParams["previousPdfSelectionKeyRef"] = {
    current: null,
  };
  const focused = { current: new Set<string>() };
  const pending: SyncParams["pendingPdfImageSelectionsRef"] = {
    current: new Map([
      [
        PENDING_ID,
        {
          selectionId: PENDING_ID,
          documentId: DOCUMENT_ID,
          annotation: rectangle,
        },
      ],
    ]),
  };
  const select = (ids: string[], documentId = DOCUMENT_ID) => {
    if (ids.length > 0) {
      document.scope.selectAnnotation(2, ids[0]);
    } else {
      document.scope.deselectAnnotation();
    }
    syncEmbedPdfAnnotationSelection({
      event: {
        documentId,
        state: { selectedUids: ids },
      } as unknown as SyncParams["event"],
      annotation: {
        forDocument: () => document.scope,
      } as unknown as AnnotationCapability,
      documentManager: createDocumentManager(),
      context: {
        ...reader.context,
        uiCapabilities: {
          annotations: {
            colorUtils: {
              parseRgb: () => ({ r: 0, g: 0, b: 0 }),
              rgbToHsl: () => [0, 0, 50],
              hslToRgb: () => [1, 2, 3],
            },
          },
        },
      } as unknown as SyncParams["context"],
      pendingPdfImageSelectionsRef: pending,
      previousPdfSelectionKeyRef: previousKey,
      focusedPdfSelectorIdsRef: focused,
      setPreviousPdfSelectionKey: (key) => {
        previousKey.current = key;
      },
      setFocusedPdfSelectorIds: (ids) => {
        focused.current = ids;
      },
    });
  };
  return { ...reader, document, previousKey, focused, pending, select };
}

it("follows the selected highlight and forgets it when nothing is selected", () => {
  const { document, focused, previousKey, select } = setup();
  select([SELECTOR_ID]);
  expect([...focused.current]).toEqual([SELECTOR_ID]);
  expect(previousKey.current).toBe(`${DOCUMENT_ID}:${SELECTOR_ID}`);
  expect(document.annotation(SELECTOR_ID).color).toBe("rgb(1, 2, 3)");
  select([]);
  expect([...focused.current]).toEqual([]);
  expect(previousKey.current).toBeNull();
  expect(document.annotation(SELECTOR_ID).color).toBe("#FDFF95");
});

it("removes an unconfirmed rectangle when its selection ends", () => {
  const { document, pending, emitted, select } = setup();
  select([PENDING_ID]);
  expect(document.ids()).toContain(PENDING_ID);
  select([]);
  expect(document.ids()).toEqual([SELECTOR_ID]);
  expect(pending.current.size).toBe(0);
  expect(emitted).toEqual([
    { type: "pdfImageSelectionDismissed", selectionId: PENDING_ID },
  ]);
});

it("ignores a document that is not active, and a repeated selection", () => {
  const { focused, previousKey, select } = setup();
  select([SELECTOR_ID], "document-2");
  expect(focused.current.size).toBe(0);
  expect(previousKey.current).toBeNull();
  select([SELECTOR_ID]);
  const first = focused.current;
  select([SELECTOR_ID]);
  expect(focused.current).toBe(first);
});
