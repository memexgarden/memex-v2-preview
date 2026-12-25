import { expect, it, onTestFinished, vi } from "vitest";
import {
  holdCloudCalls,
  seedOwnNote,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import videoFixture from "@/features/testing/fixtures/content-types/youtube-video-mzhIr7BfpI0.json";
import webPageFixture from "@/features/testing/fixtures/content-types/web.json";
import { NamedEntityAssociationsPanelLogic } from "@/features/notes-list/ui/named-entity-associations-panel-logic";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import type { SearchResultEntity } from "../../types";
import { setupSearchApp, startWithResults } from "./test-search-app";
import { fixtureResults, ids } from "./test-search-logic";

const fixtureChannel = videoFixture.videoInfo.channel_title;

const failure = () => new Error("Server unavailable");

type App = Awaited<ReturnType<typeof startWithResults>>;

function failStorageWrites({ webExtAPIs }: App, ...keys: string[]) {
  const { local } = webExtAPIs.storage;
  const set = local.set.bind(local);
  vi.spyOn(local, "set").mockImplementation(async (items: object) => {
    if (keys.some((key) => key in items)) throw new Error("Storage is full");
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
    reportsOf,
    shownErrors,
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
  await expect
    .poll(() => reportsOf("delete-results"))
    .toEqual(["search:delete-results-failed"]);
  expect(shownErrors).toEqual([]);
}, 30_000);

it("does not delete when the account changes before the confirmation", async () => {
  const app = await startWithResults();
  const { logic } = app;
  const deletes = holdCloudCalls(app.cloud, "delete-content-entity");

  const finished = logic.deleteEntity(ids[1]);
  await app.switchTo(app.second);
  app.globalLogic.acceptAuthenticatedUser(app.secondUser);
  logic.plugins.confirmation.confirm();
  await finished;

  expect(deletes.calls).toEqual([]);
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

it("shows why another person's note could not be saved to the library", async () => {
  const { logic, cloud, shownErrors } = await startWithResults();
  const saves = holdCloudCalls(cloud, "save-user-library-entry");

  const finished = logic.saveAnnotationToLibrary(ids[0]);
  const { reply } = await saves.next();
  reply.reject(failure());

  await expect(finished).resolves.toBeUndefined();
  expect(shownErrors).toEqual([
    {
      type: "showError",
      errorCategory: "red",
      message: "Could not save content: Server unavailable",
    },
  ]);
}, 30_000);

it("adds an unsaved note of another person to the library", async () => {
  const { logic, cloud, firstUser, secondUser, sql, shownErrors } =
    await startWithResults();
  const { note } = await seedOwnNote({ sql, firstUser: secondUser });
  // The server function writes with the rights of the server.
  cloud.setMockResponse(
    "save-user-library-entry",
    async (input: { contentEntityId: string }) => {
      const { rows } = await sql.query<{ libraryId: string }>(
        `insert into public.user_content_entities (user_id, content_id)
         values ($1, $2) returning id as "libraryId"`,
        [firstUser.id, input.contentEntityId],
      );
      return rows[0];
    },
  );

  const saved = await logic.saveUnsavedResult({
    ...fixtureResults[0],
    id: note,
    type: "annotation",
    user_id: secondUser.id,
    unsaved: true,
  } as SearchResultEntity);

  expect(saved).toMatchObject({
    id: note,
    user_id: secondUser.id,
    unsaved: false,
  });
  expect(shownErrors).toEqual([]);
}, 30_000);

it("does not give a result saved to the library to the next account", async () => {
  const app = await startWithResults();
  const { logic, globalLogic, sql, storage, firstUser } = app;
  const { rows } = await sql.query<{ id: string }>(
    "insert into public.content_entities (type, external_id, metadata) values ('web', $1, jsonb_build_object('url', $1::text)) returning id",
    [webPageFixture.url],
  );
  const page = rows[0].id;
  await sql.query(
    "update public.user_profiles set entitlements = jsonb_build_object($2::text, 1000000) where id = $1",
    [firstUser.id, "usageBalancePaygMicros"],
  );
  // The server function saves through the same shared storage code.
  app.cloud.setMockResponse("save-user-library-entry", () =>
    storage.pageInteractions.saveUserLibraryEntry({
      userId: firstUser.id,
      contentEntityId: page,
    }),
  );
  const lastRead = app.holdNext("get_accessible_content_entity_tags");

  const finished = logic.saveAnnotationToLibrary(page);
  await lastRead.reached;
  await app.switchTo(app.second);
  globalLogic.acceptAuthenticatedUser(app.secondUser);
  lastRead.release();

  await expect(finished).resolves.toMatchObject({ id: page });
  const saved = await sql.query<{ user_id: string }>(
    "select user_id from public.user_content_entities where content_id = $1",
    [page],
  );
  expect(saved.rows).toEqual([{ user_id: firstUser.id }]);
  expect(globalLogic.state.contentEntities).not.toHaveProperty(page);
}, 30_000);

it("reports a selection and a column limit that could not be saved", async () => {
  const app = await startWithResults();
  const captured = vi.spyOn(app.services.errorHandling, "captureError");
  const reports = () =>
    captured.mock.calls.map(([, options]) => options.context);
  const selection = createAppUICapabilities().search.createSelectionController(
    app.bgModules.searchPersistence,
  );
  failStorageWrites(
    app,
    "selected-search-content-ids",
    "search-grid-max-column-count",
  );

  selection.toggleSelection(ids[0]);
  await expect.poll(reports).toEqual(["search:save-selection-failed"]);

  captured.mockClear();
  app.logic.setGridMaxColumnCount(2);
  await expect.poll(reports).toEqual(["search:save-grid-column-count-failed"]);
}, 30_000);

it.each(["the results", "the search field"])(
  "Enter in %s selects the summary of a result in the summary mode",
  async (place) => {
    const onSelect = vi.fn();
    const { logic } = await startWithResults({ onSelect });
    const press = (key: string) => ({
      key,
      preventDefault: () => {},
      stopPropagation: () => {},
    });
    logic.setSelectedReferenceMode("summary");
    logic.handleKeyboardEvent(press("ArrowDown"));

    await (place === "the results"
      ? logic.handleKeyboardEvent(press("Enter"))
      : logic.submitDraftQuery());

    await expect.poll(() => onSelect.mock.calls.length).toBe(1);
    expect(logic.state.selectSummaryState).toBe("success");
  },
  30_000,
);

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
