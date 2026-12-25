import { Task, type PdfErrorReason, type Rect } from "@embedpdf/models";
import { expect, it, onTestFinished, vi } from "vitest";
import type { SelectorEntity } from "@app/common/features/page-interactions/types";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { ErrorBoxLogic } from "@/features/in-page-ui/ui/error-box/error-box-logic";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import { anchorAndScrollEmbedPdfToSelector } from "./embedpdf-selector-scroll";
import { createPdfDocumentPagePart } from "./page-part";
import {
  createAnnotationScope,
  createRegistry,
  createResolvedDocument,
  DOCUMENT_ID,
  PDF_ID,
  rect,
  textSelector,
} from "./test-fixtures/embedpdf-fakes";

type SearchTask = Task<
  { results: { pageIndex: number; charIndex: number; rects: Rect[] }[] },
  PdfErrorReason
>;

const citation = (id: string, quote: string) =>
  textSelector({ id, quote, selector_type: "text_chunk" } as never);

const PDF = createResolvedDocument().entity;
const OTHER_PDF = {
  ...PDF,
  id: "55555555-5555-4555-8555-555555555555",
  external_id: "other-pdf",
};
const TIMEOUT_MS = 30_000;

/**
 * The real app with an open PDF and its error box. The test answers each
 * search of the PDF engine.
 */
async function openPdf(selectors: SelectorEntity[] = []) {
  const app = await setupSharedReadApp();
  const { globalLogic, bgModules, uiServices: services } = app;
  globalLogic.addContentEntitiesToCache([
    PDF,
    OTHER_PDF,
    citation("older", "first"),
    citation("newer", "second"),
    ...selectors,
  ]);
  globalLogic.activateViewerContent(PDF_ID);
  app.capturedErrors.length = 0;
  const errorBox = new ErrorBoxLogic({
    services,
    bgModules,
    storage: {} as never,
    events: globalLogic.events,
    initialInputs: { readUser: () => globalLogic.state.user } as never,
  });
  onTestFinished(() => errorBox.cleanup());
  await errorBox.initialize();
  const searches: { probe: string; task: SearchTask }[] = [];
  const pages = [0, 1].map((index) => ({ index }));
  const scrolledTo: number[] = [];
  const registry = Object.assign(
    createRegistry({
      annotation: { forDocument: () => createAnnotationScope([]).scope },
      scroll: {
        forDocument: () => ({
          scrollToPage: ({ pageNumber }: { pageNumber: number }) =>
            scrolledTo.push(pageNumber),
        }),
      },
      "document-manager": {
        getActiveDocumentId: () => DOCUMENT_ID,
        getOpenDocuments: () => [{ id: DOCUMENT_ID, status: "loaded" }],
        getDocument: () => ({ pages }),
      },
    }),
    {
      getEngine: () => ({
        searchAllPages: (_document: unknown, probe: string) => {
          const task: SearchTask = new Task();
          searches.push({ probe, task });
          return task;
        },
        getPageTextRects: () => {
          const task = new Task<unknown[], PdfErrorReason>();
          task.resolve([]);
          return task;
        },
      }),
    },
  );
  const owner = new AbortController();
  const requests = new LatestRequest(owner.signal);
  const open = (contentId: string) =>
    anchorAndScrollEmbedPdfToSelector({
      context: { bgModules, events: globalLogic.events, globalLogic },
      registryRef: { current: registry },
      annotationLoadedDocumentIdsRef: { current: new Set([DOCUMENT_ID]) },
      contentId,
      signal: requests.start(),
    });
  const answered: string[] = [];
  onTestFinished(
    globalLogic.registerReaderDocumentPagePart(
      () => PDF_ID,
      createPdfDocumentPagePart({
        getEngine: () => null,
        getActiveDocument: () => null,
        anchorAndScrollToSelector: async (contentId) => {
          await open(contentId);
          answered.push(contentId);
        },
      }),
    ),
  );
  return {
    ...app,
    owner,
    scrolledTo,
    searches,
    open,
    messages: () => errorBox.state.errors.map(({ message }) => message),
    /** Sends the event that a click on a citation sends to all listeners. */
    click: async (contentId: string) => {
      globalLogic.events.emitDetached({ type: "scrollToHighlight", contentId });
      await vi.waitFor(() => expect(answered).toContain(contentId));
    },
    /** Answers the searches of one citation with a match on a page. */
    find: (probe: string, pageIndex: number) => {
      for (const search of searches.filter((entry) => entry.probe === probe)) {
        search.task.resolve({
          results: [{ pageIndex, charIndex: 0, rects: [rect(0, 0, 5, 5)] }],
        });
      }
    },
  };
}

it(
  "scrolls only to the newest citation and stops the older search",
  async () => {
    const pdf = await openPdf();
    const older = pdf.open("older");
    await vi.waitFor(() => expect(pdf.searches).toHaveLength(1));
    const newer = pdf.open("newer");
    await vi.waitFor(() => expect(pdf.searches).toHaveLength(2));
    pdf.find("second", 1);
    await newer;
    pdf.find("first", 0);
    await older;

    expect(pdf.scrolledTo).toEqual([2]);
    expect(pdf.messages()).toEqual([]);
  },
  TIMEOUT_MS,
);

it(
  "shows no message when the document closes during the search",
  async () => {
    const pdf = await openPdf();
    const opening = pdf.open("older");
    await vi.waitFor(() => expect(pdf.searches).toHaveLength(1));
    pdf.owner.abort();
    pdf.searches[0]!.task.resolve({ results: [] });
    await opening;

    expect(pdf.messages()).toEqual([]);
    expect(pdf.capturedErrors).toEqual([]);
  },
  TIMEOUT_MS,
);

it(
  "shows one message when the PDF does not have the passage",
  async () => {
    const pdf = await openPdf();
    const clicked = pdf.click("older");
    await vi.waitFor(() => expect(pdf.searches).toHaveLength(1));
    pdf.searches[0]!.task.resolve({ results: [] });
    await clicked;

    await vi.waitFor(() =>
      expect(pdf.messages()).toEqual([
        "Could not find this passage in the PDF.",
      ]),
    );
  },
  TIMEOUT_MS,
);

it(
  "leaves a citation of another document to the page that opens",
  async () => {
    const pdf = await openPdf([
      {
        ...citation("other", "third"),
        target_id: OTHER_PDF.id,
        external_id: OTHER_PDF.external_id,
      },
    ]);

    await pdf.click("other");

    // The database does not have the other document, so its page cannot open.
    await vi.waitFor(() =>
      expect(pdf.messages()).toEqual([
        "Could not open the page of the highlight.",
      ]),
    );
    expect(pdf.searches).toEqual([]);
  },
  TIMEOUT_MS,
);

it.each([
  {
    name: "a highlight that is not available",
    id: "missing",
    message:
      "Could not scroll to this highlight. The highlight is not available.",
  },
  {
    name: "a highlight without a position in the PDF",
    id: "unplaced",
    message:
      "Could not scroll to this highlight. It has no position in the PDF.",
  },
])(
  "shows one message for $name",
  async ({ id, message }) => {
    const pdf = await openPdf([
      textSelector({ id: "unplaced", position: undefined }),
    ]);

    await pdf.click(id);

    await vi.waitFor(() => expect(pdf.messages()).toEqual([message]));
  },
  TIMEOUT_MS,
);
