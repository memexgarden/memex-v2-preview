// @vitest-environment jsdom
import { expect, it } from "vitest";
import { Effect } from "effect";
import {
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
  await Effect.runPromise(
    openPdfImageSelectorReference({
      selector: textSelector(),
      event,
      context: opened.context,
      isSameAccount: () => true,
    }),
  );
  expect(opened.emitted).toEqual([emitted]);
  expect(opened.savedNotes).toEqual([]);
});

it("saves a note with the highlight when no destination was chosen", async () => {
  const { context, savedNotes, emitted } = createReaderContext();
  await Effect.runPromise(
    openPdfImageSelectorReference({
      selector: textSelector(),
      event: {},
      context,
      isSameAccount: () => true,
    }),
  );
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
    await Effect.runPromise(
      finalizeSavedEmbedPdfAnnotationSelector({
        selector: textSelector(),
        annotation,
        annotationCapability: { forDocument: () => document.scope },
        documentId: DOCUMENT_ID,
        pendingAction: null,
        cachedSelection: null,
        context,
        isSameAccount: () => true,
        ...params,
      }),
    );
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
