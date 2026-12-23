// @vitest-environment jsdom
import { expect, it } from "vitest";
import type { SelectionCapability } from "@embedpdf/react-pdf-viewer";
import {
  finalizeEmbedPdfTextSelectionCreation,
  finalizeSavedEmbedPdfAnnotationSelector,
  openPdfImageSelectorReference,
} from "./embedpdf-selector-reference";
import {
  createAnnotationScope,
  createReaderContext,
  DOCUMENT_ID,
  highlightAnnotation,
  PDF_ID,
  SELECTOR_ID,
  textSelector,
} from "./test-fixtures/embedpdf-fakes";

const referenceNote = {
  type: "doc",
  content: [{ type: "memex-reference", attrs: { contentId: SELECTOR_ID } }],
};

const routes = [
  {
    name: "the last active editor",
    event: { addToActiveEditor: true, shiftKey: true },
    emitted: {
      type: "selectorReferenceAddRequested",
      selectorId: SELECTOR_ID,
      routing: "last-active-editor",
      shiftKey: true,
    },
  },
  {
    name: "the AI chat",
    event: { addToAi: true },
    emitted: {
      type: "sidebarOpen",
      tab: "summarize",
      selectorReferenceRouting: "last-active-editor",
      initEditor: { "memex-reference": { contentId: SELECTOR_ID } },
    },
  },
  {
    name: "a new note",
    event: { openEditor: true },
    emitted: {
      type: "selectorReferenceAddRequested",
      selectorId: SELECTOR_ID,
      routing: "new-note",
    },
  },
];

it.each(routes)("sends a highlight to $name", async ({ event, emitted }) => {
  const opened = createReaderContext();
  await openPdfImageSelectorReference({
    selector: textSelector(),
    event,
    context: opened.context,
  });
  expect(opened.emitted).toEqual([emitted]);
  expect(opened.savedNotes).toEqual([]);

  let cleared = 0;
  const created = createReaderContext();
  await finalizeEmbedPdfTextSelectionCreation({
    selection: {
      forDocument: () => ({ clear: () => (cleared += 1) }),
    } as unknown as SelectionCapability,
    documentId: DOCUMENT_ID,
    selector: textSelector(),
    event,
    context: created.context,
  });
  expect(created.emitted).toEqual([emitted]);
  expect(cleared).toBe(1);
});

it("saves a note with the highlight when no destination was chosen", async () => {
  const { context, savedNotes, emitted } = createReaderContext();
  await openPdfImageSelectorReference({
    selector: textSelector(),
    event: {},
    context,
  });
  expect(savedNotes).toEqual([
    { content: referenceNote, targetId: PDF_ID, id: "note-new" },
  ]);
  expect(emitted).toEqual([]);
});

it("saves the note of a new highlight once and links the annotation to its selector", async () => {
  const annotation = highlightAnnotation({ id: "native-1" });
  const finalize = async (params: {
    nativeEventType: string;
    skipReferenceAnnotationSave?: boolean;
  }) => {
    const document = createAnnotationScope([annotation]);
    const { context, savedNotes } = createReaderContext();
    await finalizeSavedEmbedPdfAnnotationSelector({
      selector: textSelector(),
      annotation,
      annotationCapability: { forDocument: () => document.scope },
      documentId: DOCUMENT_ID,
      pendingAction: null,
      cachedSelection: null,
      context,
      ...params,
    });
    expect(document.annotation("native-1").custom).toEqual({
      memexSelectorId: SELECTOR_ID,
    });
    return savedNotes.length;
  };
  expect(await finalize({ nativeEventType: "create" })).toBe(1);
  expect(await finalize({ nativeEventType: "update" })).toBe(0);
  expect(
    await finalize({
      nativeEventType: "create",
      skipReferenceAnnotationSave: true,
    }),
  ).toBe(0);
});
