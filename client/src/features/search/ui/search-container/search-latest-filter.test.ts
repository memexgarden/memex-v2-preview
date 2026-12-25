import { expect, it, vi } from "vitest";
import {
  buildSavedPage,
  seedOwnNote,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { TIME_RANGE_SEARCH_DEBOUNCE_MS } from "./search-logic-constants";
import { setupSearchApp, startWithResults } from "./test-search-app";
import { fixtureResults, ids } from "./test-search-logic";

type SearchRequest = { timeRange?: { end?: number }; scopeExpression?: object };
type SearchApp = Awaited<ReturnType<typeof startWithResults>>;

/** The search server now gives only the last fixture result. */
function answerWithLastResult({ cloud }: SearchApp) {
  const requests: SearchRequest[] = [];
  const meta = { returnedCount: 1, hasMore: false };
  cloud.setMockResponse("stream-search", async (input: unknown) => {
    requests.push(input as SearchRequest);
    return [
      { type: "results", results: fixtureResults.slice(2), meta },
      { type: "complete", meta },
    ];
  });
  return requests;
}

/** Holds the next write of the browser storage. */
function holdStorageWrite({ webExtAPIs }: SearchApp) {
  const started = Promise.withResolvers<void>();
  const write = Promise.withResolvers<void>();
  vi.spyOn(webExtAPIs.storage.local, "set").mockImplementationOnce(() => {
    started.resolve();
    return write.promise;
  });
  return { started: started.promise, ...write };
}

it("runs one search when a filter changes while a date search waits", async () => {
  const app = await startWithResults();
  const requests = answerWithLastResult(app);

  await app.logic.setEndDate(1_000);
  await app.logic.toggleContentType("youtube");
  await expect.poll(app.shownIds).toEqual(ids.slice(2));
  await new Promise((resolve) =>
    setTimeout(resolve, TIME_RANGE_SEARCH_DEBOUNCE_MS + 200),
  );

  expect(requests).toHaveLength(1);
  expect(requests[0].timeRange?.end).toBe(1_000);
  expect(JSON.stringify(requests[0].scopeExpression)).toContain(
    '"contentType":"youtube"',
  );
}, 30_000);

it("shows the results of a tag before the open sidebar is saved", async () => {
  const app = await startWithResults({ displayContext: "sidebar" });
  answerWithLastResult(app);
  const save = holdStorageWrite(app);

  const added = app.logic.addTagFilterAndOpenSidebar(crypto.randomUUID());
  await save.started;

  await expect.poll(app.shownIds).toEqual(ids.slice(2));
  save.resolve();
  await added;
}, 30_000);

it("shows the results of a tag and reports one time that the open sidebar could not be saved", async () => {
  const app = await startWithResults({ displayContext: "sidebar" });
  answerWithLastResult(app);
  const save = holdStorageWrite(app);
  save.reject(new Error("Storage is full"));

  await app.logic.addTagFilterAndOpenSidebar(crypto.randomUUID());

  await expect.poll(app.shownIds).toEqual(ids.slice(2));
  expect(app.reportsOf("preferences")).toEqual([
    "search-dashboard-preferences-save-failed",
  ]);
  expect(app.shownErrors).toHaveLength(1);
}, 30_000);

it("keeps the stored state out of a page that closed during its load", async () => {
  const { logic, modules, webExtAPIs, reportsOf } = await setupSearchApp();
  await modules.searchPersistence.remoteInterface.setGridMaxColumnCount(2);
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const { get } = webExtAPIs.storage.local;
  vi.spyOn(webExtAPIs.storage.local, "get").mockImplementation(
    async (...args: Parameters<typeof get>) => {
      started.resolve();
      await release.promise;
      return get.apply(webExtAPIs.storage.local, args);
    },
  );
  const before = logic.state.gridMaxColumnCount;
  const loading = logic.initialize();
  await started.promise;

  const closed = logic.cleanup();
  release.resolve();
  await Promise.allSettled([closed, loading]);

  expect(before).not.toBe(2);
  expect(logic.state.gridMaxColumnCount).toBe(before);
  expect(reportsOf("search")).toEqual([]);
}, 30_000);

it("shows no note marks of results that a new search replaced", async () => {
  const app = await startWithResults();
  const { page, externalId } = await seedOwnNote(app);
  const meta = { returnedCount: 1, hasMore: false };
  app.cloud.setMockResponse("stream-search", [
    { type: "results", results: [buildSavedPage(page, externalId)], meta },
    { type: "complete", meta },
  ]);
  const marks = () => app.logic.state.searchResultNotePresenceByContentEntityId;
  app.logic.setQuery("spaced repetition");
  await app.logic.submitQuery();
  await expect.poll(app.shownIds).toEqual([page]);
  const read = app.holdNext("get_search_result_note_presence");
  app.globalLogic.events.emitDetached({
    type: "contentEntitiesChanged",
    entityIds: [page],
  });
  await read.reached;
  answerWithLastResult(app);

  app.logic.setQuery("why we forget what we read");
  await app.logic.submitQuery();
  await expect.poll(app.shownIds).toEqual(ids.slice(2));
  expect(marks()).not.toHaveProperty(page);
  read.release();
  await new Promise((resolve) => setTimeout(resolve, 100));

  expect(marks()).not.toHaveProperty(page);
}, 30_000);
