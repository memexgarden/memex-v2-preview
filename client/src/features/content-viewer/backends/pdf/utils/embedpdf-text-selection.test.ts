// @vitest-environment jsdom
import { expect, it } from "vitest";
import {
  clearEmbedPdfTextSelectionForTooltipTransition,
  createEmbedPdfHighlightForCurrentSelection,
} from "./embedpdf-text-selection";
import {
  createAnnotationScope,
  createRegistry,
  DOCUMENT_ID,
  rect,
} from "./test-fixtures/embedpdf-fakes";

function setup(params: { selected: boolean }) {
  const document = createAnnotationScope([]);
  const calls: string[] = [];
  const registry = createRegistry({
    annotation: {
      forDocument: () => document.scope,
      getTool: (id: string) => ({
        id,
        defaults: { type: 9, color: "#A7E8FF" },
      }),
      setActiveTool: (id: string | null) => calls.push(`tool:${id}`),
    },
    selection: {
      forDocument: () => ({
        getFormattedSelection: () =>
          params.selected
            ? [1, 2].map((pageIndex) => ({
                pageIndex,
                rect: rect(0, 0, 50, 10),
                segmentRects: [rect(0, 0, 50, 10)],
              }))
            : [],
        clear: () => calls.push("clear"),
      }),
    },
  });
  return { document, calls, registry };
}

const cachedSelection = {
  documentId: DOCUMENT_ID,
  data: {
    formattedSelection: [],
    highlightRects: {},
    boundingRects: [],
    selectedTextParts: ["Attention"],
    selectedText: "Attention",
    selectionState: { selection: null, slices: {} },
  },
};

it("creates one highlight for each selected page and clears the selection", () => {
  const { document, calls, registry } = setup({ selected: true });
  expect(
    createEmbedPdfHighlightForCurrentSelection({
      registry,
      documentId: DOCUMENT_ID,
      latestSelectionRef: { current: cachedSelection },
    }),
  ).toBe(true);
  const created = document.ids().map((id) => document.annotation(id));
  expect(created.map((entry) => entry.pageIndex)).toEqual([1, 2]);
  expect(created.map((entry) => entry.custom)).toEqual([
    { text: "Attention" },
    { text: "Attention" },
  ]);
  expect(document.selectedIds()).toEqual([document.ids()[1]]);
  expect(calls).toEqual(["clear", "tool:null"]);
});

it("does not store the text of a selection in another document", () => {
  const { document, registry } = setup({ selected: true });
  createEmbedPdfHighlightForCurrentSelection({
    registry,
    documentId: DOCUMENT_ID,
    latestSelectionRef: {
      current: { ...cachedSelection, documentId: "document-2" },
    },
  });
  expect(document.annotation(document.ids()[0]!).custom).toBeUndefined();
});

it("changes nothing without a selection", () => {
  const { document, calls, registry } = setup({ selected: false });
  expect(
    createEmbedPdfHighlightForCurrentSelection({
      registry,
      documentId: DOCUMENT_ID,
      latestSelectionRef: { current: cachedSelection },
    }),
  ).toBe(false);
  expect(document.ids()).toEqual([]);
  expect(calls).toEqual([]);
});

it("clears the text selection only when an annotation takes over", () => {
  let cleared = 0;
  const selection = {
    forDocument: () => ({ clear: () => (cleared += 1) }),
  } as unknown as Parameters<
    typeof clearEmbedPdfTextSelectionForTooltipTransition
  >[0]["selection"];
  for (const shouldSelectAnnotation of [false, true]) {
    clearEmbedPdfTextSelectionForTooltipTransition({
      selection,
      documentId: DOCUMENT_ID,
      followUp: { shouldSelectAnnotation },
    });
  }
  expect(cleared).toBe(1);
});
