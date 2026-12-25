// @vitest-environment happy-dom
import { expect, it } from "vitest";
import { TIME_RANGE_SEARCH_DEBOUNCE_MS } from "./search-logic-constants";
import {
  createSearchLogicHarness,
  deferred,
  fixtureResults,
  startDashboard,
} from "./test-search-logic";

const afterDebounce = TIME_RANGE_SEARCH_DEBOUNCE_MS + 100;

async function startSidebar(setLocalSetting: () => Promise<void>) {
  const search = await startDashboard({
    inputs: { displayContext: "sidebar" },
    answers: { "settings.setLocalSetting": setLocalSetting },
    pages: [{ results: fixtureResults }],
  });
  const reports = () =>
    search.errors.flatMap((event) =>
      event.type === "captureError" ? [event.options?.context] : [],
    );
  return { ...search, reports };
}

it("runs one search when a filter changes while a date search waits", async () => {
  const { logic, searchCalls, settle } = await startDashboard({
    pages: [{ results: fixtureResults }],
  });
  const before = searchCalls.length;

  await logic.setEndDate(fixtureResults[0].created_at + 1_000);
  await logic.toggleContentType("youtube");
  await settle(afterDebounce);

  expect(searchCalls).toHaveLength(before + 1);
  expect(searchCalls.at(-1)).toMatchObject({
    timeRange: { end: fixtureResults[0].created_at + 1_000 },
  });
  const scope = JSON.stringify(searchCalls.at(-1)?.scopeExpression);
  expect(scope).toContain('"contentType":"youtube"');
});

it("searches with a tag before the open sidebar is saved", async () => {
  const save = deferred();
  const { logic, searchCalls, settle } = await startSidebar(() => save.promise);
  const before = searchCalls.length;

  const added = logic.addTagFilterAndOpenSidebar("tag-1");
  await settle();

  expect(searchCalls).toHaveLength(before + 1);
  save.resolve();
  await added;
});

it("reports one time that the open sidebar could not be saved", async () => {
  const { logic, searchCalls, settle, reports, shownErrors } =
    await startSidebar(() => Promise.reject(new Error("Storage is full")));
  const before = searchCalls.length;

  await logic.addTagFilterAndOpenSidebar("tag-1");
  await settle();

  expect(searchCalls).toHaveLength(before + 1);
  expect(reports()).toEqual(["search-dashboard-preferences-save-failed"]);
  expect(shownErrors).toHaveLength(1);
});

it("keeps the stored state of a closed page out of its state", async () => {
  const stored = deferred();
  const search = await createSearchLogicHarness({
    answers: {
      "searchPersistence.getGridMaxColumnCount": () =>
        stored.promise.then(() => 2),
    },
    pages: [{ results: fixtureResults }],
  });
  const started = search.logic.initialize();
  await search.settle();
  const before = search.logic.state.gridMaxColumnCount;

  await search.dispose();
  stored.resolve();
  await started.catch(() => {});
  await search.settle();

  expect(before).not.toBe(2);
  expect(search.logic.state.gridMaxColumnCount).toBe(before);
  expect(search.errors).toEqual([]);
});

it("shows no note marks of the results that a new search replaced", async () => {
  const oldMarks = deferred();
  let reads = 0;
  const { logic, globalLogic, settle } = await startDashboard({
    answers: {
      "search.loadSearchResultNotePresence": async () => {
        reads += 1;
        if (reads > 1) return {};
        await oldMarks.promise;
        return { [fixtureResults[0].id]: true };
      },
    },
    pages: [{ results: fixtureResults }, { results: fixtureResults.slice(1) }],
  });
  reads = 0;
  globalLogic.events.emitDetached({
    type: "contentEntitiesChanged",
    entityIds: [fixtureResults[0].id],
  });
  await settle();
  expect(reads).toBe(1);

  logic.setQuery("why we forget what we read");
  await logic.submitQuery();
  oldMarks.resolve();
  await settle();

  expect(
    logic.state.searchResultNotePresenceByContentEntityId,
  ).not.toHaveProperty(fixtureResults[0].id);
});
