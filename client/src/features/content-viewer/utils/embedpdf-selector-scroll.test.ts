// @vitest-environment jsdom
import { Task, type PdfErrorReason, type Rect } from "@embedpdf/models";
import { expect, it, onTestFinished, vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { ErrorBoxLogic } from "@/features/in-page-ui/ui/error-box/error-box-logic";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import { anchorAndScrollEmbedPdfToSelector } from "./embedpdf-selector-scroll";
import {
  createAnnotationScope,
  createReaderContext,
  createRegistry,
  DOCUMENT_ID,
  rect,
  textSelector,
} from "./test-fixtures/embedpdf-fakes";

type SearchTask = Task<
  { results: { pageIndex: number; charIndex: number; rects: Rect[] }[] },
  PdfErrorReason
>;

const citation = (id: string, quote: string) =>
  textSelector({ id, quote, selector_type: "text_chunk" } as never);

/** A PDF with two citations. The test answers each search of the engine. */
function openPdf() {
  const reader = createReaderContext({
    contentEntities: [citation("older", "first"), citation("newer", "second")],
  });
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
  return {
    ...reader,
    owner,
    scrolledTo,
    searches,
    open: (contentId: string) =>
      anchorAndScrollEmbedPdfToSelector({
        context: reader.context,
        registryRef: { current: registry },
        annotationLoadedDocumentIdsRef: { current: new Set([DOCUMENT_ID]) },
        contentId,
        signal: requests.start(),
      }),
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

it("scrolls only to the newest citation and stops the older search", async () => {
  const pdf = openPdf();
  const older = pdf.open("older");
  await vi.waitFor(() => expect(pdf.searches).toHaveLength(1));
  const newer = pdf.open("newer");
  await vi.waitFor(() => expect(pdf.searches).toHaveLength(2));
  pdf.find("second", 1);
  await newer;
  pdf.find("first", 0);
  await older;

  expect(pdf.scrolledTo).toEqual([2]);
  expect(pdf.emitted).toEqual([]);
});

it("shows no message when the document closes during the search", async () => {
  const pdf = openPdf();
  const opening = pdf.open("older");
  await vi.waitFor(() => expect(pdf.searches).toHaveLength(1));
  pdf.owner.abort();
  pdf.searches[0]!.task.resolve({ results: [] });
  await opening;

  expect(pdf.emitted).toEqual([]);
  expect(pdf.capturedErrors).toEqual([]);
});

it("shows in the error box that the PDF does not have the passage", async () => {
  const pdf = openPdf();
  const events = new EventEmitter<ExtUIEvent>();
  Object.assign(pdf.context, { events });
  const errorBox = new ErrorBoxLogic({
    services: pdf.context.services,
    bgModules: pdf.context.bgModules,
    storage: {} as never,
    events,
    initialInputs: { readUser: () => null } as never,
  });
  onTestFinished(() => errorBox.cleanup());
  await errorBox.initialize();

  const opening = pdf.open("older");
  await vi.waitFor(() => expect(pdf.searches).toHaveLength(1));
  pdf.searches[0]!.task.resolve({ results: [] });
  await opening;

  await vi.waitFor(() =>
    expect(errorBox.state.errors.map(({ message }) => message)).toEqual([
      "Could not find this passage in the PDF",
    ]),
  );
});
