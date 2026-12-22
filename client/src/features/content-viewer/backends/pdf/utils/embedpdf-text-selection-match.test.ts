// @vitest-environment jsdom
import { expect, it } from "vitest";
import {
  doesEmbedPdfTextSelectionMatchAnnotation,
  getNativePdfTextSelectionFollowUp,
} from "./embedpdf-text-selection-match";
import {
  DOCUMENT_ID,
  highlightAnnotation,
  rect,
  textSelector,
} from "./test-fixtures/embedpdf-fakes";

it("matches a selection that touches the annotation on the same page", () => {
  const matches = (pageIndex: number, x: number) =>
    doesEmbedPdfTextSelectionMatchAnnotation({
      data: {
        formattedSelection: [
          {
            pageIndex,
            rect: rect(x, 20, 10, 10),
            segmentRects: [rect(x, 20, 10, 10)],
          },
        ],
      },
      annotation: highlightAnnotation(),
    });
  expect(matches(2, 50)).toBe(true);
  expect(matches(2, 110)).toBe(false);
  expect(matches(3, 50)).toBe(false);
});

it("opens the reference that the reader asked for in this document", () => {
  const followUp = (documentId: string, openEditor?: boolean) =>
    getNativePdfTextSelectionFollowUp({
      selector: textSelector(),
      annotation: highlightAnnotation(),
      documentId: DOCUMENT_ID,
      pendingAction: { selectionId: "selection-1", documentId, openEditor },
      cachedSelection: null,
    });
  expect(followUp(DOCUMENT_ID, true)).toEqual({
    shouldSelectAnnotation: true,
    shouldResetActiveTool: true,
    shouldClearPendingAction: true,
    followUp: "reference",
  });
  const noFollowUp = {
    shouldSelectAnnotation: true,
    shouldResetActiveTool: false,
    shouldClearPendingAction: false,
    followUp: null,
  };
  expect(followUp("document-2", true)).toEqual(noFollowUp);
  expect(followUp(DOCUMENT_ID)).toEqual(noFollowUp);
});

it("does nothing when no selector was saved", () => {
  expect(
    getNativePdfTextSelectionFollowUp({
      selector: null,
      annotation: highlightAnnotation(),
      documentId: DOCUMENT_ID,
      pendingAction: null,
      cachedSelection: null,
    }),
  ).toEqual({
    shouldSelectAnnotation: false,
    shouldResetActiveTool: false,
    shouldClearPendingAction: false,
    followUp: null,
  });
});
