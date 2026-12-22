// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { handlePdfViewerEvent } from "./embedpdf-viewer-events";
import {
  createAnnotationScope,
  createDocumentManager,
  createReaderContext,
  createRegistry,
  createResolvedDocument,
  DOCUMENT_ID,
  highlightAnnotation,
  OTHER_SELECTOR_ID,
  SELECTOR_ID,
  textSelector,
} from "./test-fixtures/embedpdf-fakes";

type EventParams = Parameters<typeof handlePdfViewerEvent>[0];

function setup(
  params: {
    pending?: boolean;
    selected?: boolean;
    contentEntities?: ContentEntity[];
    saveContentEntity?: () => Promise<never>;
  } = {},
) {
  const highlight = highlightAnnotation({ contents: "Attention" });
  const document = createAnnotationScope(
    [highlight, highlightAnnotation({ id: OTHER_SELECTOR_ID })],
    params.selected ? [SELECTOR_ID] : [],
  );
  const reader = createReaderContext({
    contentEntities: params.contentEntities,
    pageInteractions: {
      saveContentEntity:
        params.saveContentEntity ??
        (async ({ data }: { data: ContentEntity }) => data),
    },
  });
  const deletes: EventParams["pendingEmbedPdfSelectorDeletesRef"] = {
    current: new Set(),
  };
  const recolors: EventParams["pendingEmbedPdfTextMarkupRecolorsRef"] = {
    current: new Map(),
  };
  const pending: EventParams["pendingPdfImageSelectionsRef"] = {
    current: new Map(
      params.pending
        ? [
            [
              "selection-1",
              {
                selectionId: "selection-1",
                documentId: DOCUMENT_ID,
                annotation: highlight,
              },
            ],
          ]
        : [],
    ),
  };
  const registry = createRegistry({
    annotation: { forDocument: () => document.scope },
    "document-manager": createDocumentManager(),
  });
  const send = (event: EventParams["event"]) =>
    handlePdfViewerEvent({
      context: reader.context,
      resolvedDocument: createResolvedDocument(),
      registryRef: { current: registry },
      pendingEmbedPdfSelectorDeletesRef: deletes,
      pendingPdfImageSelectionsRef: pending,
      pendingEmbedPdfTextMarkupRecolorsRef: recolors,
      event,
    });
  return { ...reader, document, deletes, recolors, pending, send };
}

it("removes a highlight from the page and marks it only while EmbedPDF reports the deletion", async () => {
  const { document, deletes, send } = setup();
  send({ type: "removeHighlight", contentId: SELECTOR_ID });
  expect(document.ids()).toEqual([OTHER_SELECTOR_ID]);
  expect([...deletes.current]).toEqual([SELECTOR_ID]);
  await Promise.resolve();
  expect(deletes.current.size).toBe(0);
});

it("saves a confirmed selection with the chosen color and opens it", async () => {
  const { state, pending, savedNotes, emitted, send } = setup({
    pending: true,
  });
  send({
    type: "pdfImageSelectionCreateRequested",
    selectionId: "selection-1",
    color: 3,
  });
  expect(pending.current.size).toBe(0);
  await vi.waitFor(() =>
    expect(emitted).toContainEqual({
      type: "highlightClicked",
      contentId: SELECTOR_ID,
    }),
  );
  expect(state.contentEntities[SELECTOR_ID]).toMatchObject({ color: 3 });
  expect(savedNotes).toHaveLength(1);
});

it("shows a confirmed selection that is not saved", async () => {
  const { capturedErrors, emitted, send } = setup({
    pending: true,
    saveContentEntity: async () => {
      throw new Error("offline");
    },
  });
  send({
    type: "pdfImageSelectionCreateRequested",
    selectionId: "selection-1",
  });
  await vi.waitFor(() =>
    expect(emitted.map((event) => event.type)).toEqual(["showError"]),
  );
  expect(capturedErrors.map((event) => event.options)).toEqual([
    { context: "pdf-viewer:save-image-selector", errorClass: "red" },
  ]);
});

it("recolors an unconfirmed selection on the page and for its later save", () => {
  const { document, pending, send } = setup({ pending: true });
  send({
    type: "pdfImageSelectionColorChanged",
    selectionId: "selection-1",
    color: 3,
    colorValue: "#A7E8FF",
  });
  expect(document.annotation(SELECTOR_ID).strokeColor).toBe("#A7E8FF");
  expect(pending.current.get("selection-1")?.annotation).toMatchObject({
    strokeColor: "#A7E8FF",
  });
});

it("deletes the annotation of a dismissed selection", () => {
  const { document, pending, send } = setup({ pending: true });
  send({ type: "pdfImageSelectionDismissed", selectionId: "selection-1" });
  expect(document.ids()).toEqual([OTHER_SELECTOR_ID]);
  expect(pending.current.size).toBe(0);
});

const colorChange = {
  type: "pdfSelectorColorChanged",
  selectorId: SELECTOR_ID,
  color: 3,
  colorValue: "#A7E8FF",
} as EventParams["event"];

it("recolors a selected highlight in place", () => {
  const { document, recolors, send } = setup({
    selected: true,
    contentEntities: [textSelector()],
  });
  send(colorChange);
  expect(document.annotation(SELECTOR_ID).strokeColor).toBe("#A7E8FF");
  expect(recolors.current.size).toBe(0);
});

it("removes the annotations of an unselected text highlight so that they are drawn again", () => {
  const { document, recolors, send } = setup({
    contentEntities: [textSelector()],
  });
  send(colorChange);
  expect(document.ids()).toEqual([OTHER_SELECTOR_ID]);
  expect([...(recolors.current.get(SELECTOR_ID)?.annotationIds ?? [])]).toEqual(
    [SELECTOR_ID],
  );
});

it("draws a text highlight again when it has no annotation", () => {
  const { document, emitted, send } = setup({
    contentEntities: [textSelector()],
  });
  document.scope.deleteAnnotation(2, SELECTOR_ID);
  send(colorChange);
  expect(emitted).toEqual([{ type: "rerenderHighlights" }]);
});
