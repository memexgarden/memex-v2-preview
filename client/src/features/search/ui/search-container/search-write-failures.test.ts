import { expect, it, onTestFinished, vi } from "vitest";
import {
  holdCloudCalls,
  seedOwnNote,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import videoFixture from "@/features/testing/fixtures/content-types/youtube-video-mzhIr7BfpI0.json";
import { NamedEntityAssociationsPanelLogic } from "@/features/notes-list/ui/named-entity-associations-panel-logic";
import { setupSearchApp } from "./test-search-app";
import { fixtureResults, ids } from "./test-search-logic";

/** The channel of a captured video. */
const fixtureChannel = videoFixture.videoInfo.channel_title;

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

/** Sends feedback from the entity panel and holds the write. */
async function startFeedback() {
  const { bgModules, services, firstUser, sql, holdNext } =
    await setupSearchApp();
  const captured = vi.spyOn(services.errorHandling, "captureError");
  const { page } = await seedOwnNote({ sql, firstUser });
  const { rows } = await sql.query<{ id: string }>(
    "insert into public.named_entities (canonical_name, kind) values ($1, 'organization') returning id",
    [fixtureChannel],
  );
  const panel = new NamedEntityAssociationsPanelLogic({
    initialInputs: {
      contentEntityId: page,
      onSubmitFeedback: bgModules.search.submitNamedEntityFeedback,
      getErrorMessage: (_, fallback) => fallback,
      successMessage: "Thanks",
      browserWindow: null,
    },
  });
  onTestFinished(() => panel.cleanup());
  await panel.initialize();
  panel.openReportDialog(
    {
      namedEntity: {
        id: rows[0].id,
        canonicalName: fixtureChannel,
        normalizedName: fixtureChannel.toLowerCase(),
        kind: "organization",
      },
      extractionCertainty: "likely",
      evidenceCount: 1,
    },
    { stopPropagation: () => undefined },
  );
  const write = holdNext("named_entity_feedback");
  const finished = panel.submitReport();
  await write.reached;
  return {
    panel,
    write,
    finished,
    reports: () => captured.mock.calls.map(([, options]) => options?.context),
  };
}

it("reports entity feedback that fails after its panel closes one time", async () => {
  const { panel, write, finished, reports } = await startFeedback();

  const closed = panel.cleanup();
  write.fail(failure());
  await Promise.all([closed, finished]);

  await expect
    .poll(reports)
    .toEqual(["search:submit-named-entity-feedback-failed"]);
}, 30_000);

it("shows failed entity feedback in the open panel and reports it one time", async () => {
  const { panel, write, finished, reports } = await startFeedback();

  write.fail(failure());
  await finished;

  expect(panel.state.submitReportError).toBe(
    "Could not report entity association",
  );
  expect(panel.state.reportingAssociation).not.toBeNull();
  expect(reports()).toEqual(["search:submit-named-entity-feedback-failed"]);
}, 30_000);
