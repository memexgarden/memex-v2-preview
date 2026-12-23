import { expect, it, vi } from "vitest";
import { holdCloudCalls } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { setupSearchApp } from "./test-search-app";
import { fixtureResults, ids } from "./test-search-logic";

const failure = () => new Error("Server unavailable");

/** Starts a search that shows the fixture results. */
async function startWithResults() {
  const app = await setupSearchApp();
  const meta = { returnedCount: fixtureResults.length, hasMore: false };
  await app.logic.initialize();
  app.cloud.setMockResponse("stream-search", [
    { type: "results", results: fixtureResults, meta },
    { type: "complete", meta },
  ]);
  app.logic.setSearchMode("hybrid");
  app.logic.setQuery("why we forget what we read");
  await app.logic.submitQuery();
  await expect.poll(() => app.logic.state.loadState).toBe("success");
  app.globalLogic.addContentEntitiesToCache(fixtureResults);
  app.logic.plugins.confirmation.mountDialog();
  return {
    ...app,
    shownIds: () => app.logic.state.filteredResults.map(({ id }) => id),
    cachedIds: () =>
      ids.filter((id) => app.globalLogic.state.contentEntities[id]),
  };
}

type App = Awaited<ReturnType<typeof startWithResults>>;

/** Lets each browser storage write of this key fail. */
function failStorageWrites({ webExtAPIs }: App, key: string) {
  const { local } = webExtAPIs.storage;
  const set = local.set.bind(local);
  vi.spyOn(local, "set").mockImplementation(async (items: object) => {
    if (key in items) throw new Error("Storage is full");
    await set(items as never);
  });
}

it("puts a result back in its place when its delete fails", async () => {
  const { logic, cloud, shownIds, cachedIds, reportsOf, shownErrors } =
    await startWithResults();
  const deletes = holdCloudCalls(cloud, "delete-content-entity");

  const finished = logic.deleteEntity(ids[1]);
  logic.plugins.confirmation.confirm();
  const { reply } = await deletes.next();
  expect(shownIds()).toEqual([ids[0], ids[2]]);
  reply.reject(failure());
  await finished;

  expect(shownIds()).toEqual(ids);
  expect(cachedIds()).toEqual(ids);
  await expect
    .poll(() => reportsOf("delete-results"))
    .toEqual(["search:delete-results-failed"]);
  expect(shownErrors).toEqual([
    {
      type: "showError",
      errorCategory: "red",
      message: "Could not delete the item.",
    },
  ]);
}, 30_000);

it("puts back and selects only the results that the server did not delete", async () => {
  const { logic, cloud, shownIds, cachedIds, reportsOf, shownErrors } =
    await startWithResults();
  const deletes = holdCloudCalls<{ pageId: string }>(
    cloud,
    "delete-content-entity",
  );
  for (const id of ids) logic.toggleSelection(id);

  const finished = logic.deleteSelectedEntities();
  logic.plugins.confirmation.confirm();
  await deletes.next(2);
  expect(shownIds()).toEqual([]);
  for (const { input, reply } of deletes.calls) {
    if (input.pageId === ids[0]) {
      reply.resolve({
        deletedAnnotationContentIds: [],
        deletedSelectorContentIds: [],
      });
    } else {
      reply.reject(failure());
    }
  }
  await finished;

  expect(shownIds()).toEqual(ids.slice(1));
  expect(cachedIds()).toEqual(ids.slice(1));
  expect(logic.state.selectedContentIds).toEqual(ids.slice(1));
  await expect
    .poll(() => reportsOf("delete-results"))
    .toEqual(["search:delete-results-failed"]);
  expect(shownErrors).toHaveLength(1);
}, 30_000);

it("does not give a result back to the next account when its delete fails", async () => {
  const {
    logic,
    cloud,
    globalLogic,
    switchTo,
    second,
    secondUser,
    shownIds,
    cachedIds,
  } = await startWithResults();
  const deletes = holdCloudCalls(cloud, "delete-content-entity");

  const finished = logic.deleteEntity(ids[1]);
  logic.plugins.confirmation.confirm();
  const { reply } = await deletes.next();
  await switchTo(second);
  globalLogic.acceptAuthenticatedUser(secondUser);
  reply.reject(failure());
  await finished;

  expect(cachedIds()).not.toContain(ids[1]);
  expect(shownIds()).not.toContain(ids[1]);
}, 30_000);

it("reports a delete that fails after the search closes one time", async () => {
  const { logic, cloud, cachedIds, reportsOf, shownErrors } =
    await startWithResults();
  const deletes = holdCloudCalls(cloud, "delete-content-entity");

  const finished = logic.deleteEntity(ids[1]);
  logic.plugins.confirmation.confirm();
  const { reply } = await deletes.next();
  await logic.cleanup();
  reply.reject(failure());
  await finished;

  expect(cachedIds()).toEqual(ids);
  await expect
    .poll(() => reportsOf("delete-results"))
    .toEqual(["search:delete-results-failed"]);
  expect(shownErrors).toHaveLength(1);
}, 30_000);

it("shows that a note could not be saved to the library", async () => {
  const { logic, cloud, shownErrors } = await startWithResults();
  const saves = holdCloudCalls(cloud, "save-user-library-entry");

  const finished = logic.saveAnnotationToLibrary(ids[0]);
  const { reply } = await saves.next();
  await logic.cleanup();
  reply.reject(failure());

  await expect(finished).resolves.toBeUndefined();
  expect(shownErrors).toEqual([
    {
      type: "showError",
      errorCategory: "red",
      message: "Could not save the note to your library.",
    },
  ]);
}, 30_000);

it("reports a selection that could not be saved", async () => {
  const app = await startWithResults();
  failStorageWrites(app, "selected-search-content-ids");

  app.logic.toggleSelection(ids[0]);

  await expect
    .poll(() => app.reportsOf("save-selection"))
    .toEqual(["search:save-selection-failed"]);
  expect(app.shownErrors).toHaveLength(1);
}, 30_000);

it("reports a column limit that could not be saved", async () => {
  const app = await startWithResults();
  app.logic.setViewMode("grid");
  failStorageWrites(app, "search-grid-max-column-count");

  app.logic.setGridMaxColumnCount(2);

  await expect
    .poll(() => app.reportsOf("dashboard-preferences"))
    .toEqual(["search-dashboard-preferences-save-failed"]);
  expect(app.shownErrors).toHaveLength(1);
}, 30_000);

it("reports entity feedback that fails after the search closes and rejects for the form", async () => {
  const { logic, holdNext, reportsOf, shownErrors } = await startWithResults();
  const send = holdNext("user_content_entities");

  const finished = logic.submitNamedEntityFeedback({
    contentEntityId: ids[0],
    namedEntityId: ids[1],
    feedbackType: "wrong_entity",
  });
  await send.reached;
  await logic.cleanup();
  send.fail(failure());

  await expect(finished).rejects.toThrow();
  await expect
    .poll(() => reportsOf("named-entity-feedback"))
    .toEqual(["search:submit-named-entity-feedback-failed"]);
  expect(shownErrors).toHaveLength(1);
}, 30_000);
