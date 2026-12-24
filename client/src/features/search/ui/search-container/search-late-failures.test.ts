import { expect, it, vi } from "vitest";
import { buildTestEntitlements } from "@/features/global-ui-state/ui/test-fixtures/content-script-harness";
import { holdCloudCalls } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { setupSearchApp } from "./test-search-app";
import { fixtureResults } from "./test-search-logic";

const sharedResourceId = "123e4567-e89b-42d3-a456-426614174000";
const pageUrl = "https://developer.mozilla.org/en-US/docs/Web/API/AbortSignal";

/** Holds the next call of a browser function until the test makes it fail. */
function holdBrowserCall(owner: object, method: string) {
  const started = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<never>();
  vi.spyOn(owner as Record<string, () => unknown>, method).mockImplementation(
    () => {
      started.resolve();
      return answer.promise;
    },
  );
  return { started: started.promise, fail: answer.reject };
}

async function startVisitedLinkRemoval() {
  const app = await setupSearchApp();
  const removals = holdCloudCalls(
    app.cloud,
    "delete-visited-shared-search-link",
  );
  await app.logic.initialize();
  app.logic.plugins.confirmation.mountDialog();
  const finished = app.logic.deleteVisitedSharedSearchLink({
    sharedResourceId,
  } as never);
  app.logic.plugins.confirmation.confirm();
  const { reply } = await removals.next();
  return { ...app, finished, reply };
}

it("reports a visited link removal that fails after the page closes one time", async () => {
  const { logic, finished, reply, reportsOf, shownErrors } =
    await startVisitedLinkRemoval();

  await logic.cleanup();
  reply.reject(new Error("Server unavailable"));
  await finished;

  await expect
    .poll(() => reportsOf("visited-shared-link"))
    .toEqual(["search-visited-shared-link-removal-failed"]);
  expect(shownErrors).toEqual([
    {
      type: "showError",
      errorCategory: "red",
      message: "Server unavailable",
    },
  ]);
}, 30_000);

it("shows a failed visited link removal beside the open list only", async () => {
  const { logic, finished, reply, reportsOf, shownErrors } =
    await startVisitedLinkRemoval();

  reply.reject(new Error("Server unavailable"));
  await finished;

  expect(logic.state).toMatchObject({
    visitedSharedLinksLoadError: "Server unavailable",
    deletingVisitedSharedResourceId: null,
  });
  await expect
    .poll(() => reportsOf("visited-shared-link"))
    .toEqual(["search-visited-shared-link-removal-failed"]);
  expect(shownErrors).toEqual([]);
}, 30_000);

it("reports a page that fails to open for annotating after the search closes one time", async () => {
  const { logic, webExtAPIs, uiServices, reportsOf, shownErrors } =
    await setupSearchApp();
  await logic.initialize();
  // The test browser has the ID of the mock extension.
  vi.spyOn(uiServices.webExtension, "hasRuntimeId").mockReturnValue(true);
  const tab = holdBrowserCall(webExtAPIs.tabs, "create");

  const finished = logic.annotateResult(fixtureResults[0]);
  await tab.started;
  await logic.cleanup();
  tab.fail(new Error("The tab could not open"));
  await finished;

  await expect
    .poll(() => reportsOf("annotate-result"))
    .toEqual(["search:annotate-result-failed"]);
  expect(shownErrors).toMatchObject([
    { type: "showError", errorCategory: "red" },
  ]);
}, 30_000);

it("reports search preferences that fail to save after the page closes one time", async () => {
  const { logic, webExtAPIs, reportsOf, shownErrors } = await setupSearchApp();
  await logic.initialize();
  const save = holdBrowserCall(webExtAPIs.storage.local, "set");

  logic.toggleFilters();
  await save.started;
  await logic.cleanup();
  save.fail(new Error("Storage is full"));

  await expect
    .poll(() => reportsOf("dashboard-preferences"))
    .toEqual(["search-dashboard-preferences-save-failed"]);
  expect(shownErrors).toHaveLength(1);
}, 30_000);

it("keeps and reports a failed URL whose retry fails after the page closes", async () => {
  const { logic, cloud, sql, firstUser, reportsOf } = await setupSearchApp();
  await sql.query(
    `insert into public.content_processing_requests
       (user_id, original_payload, overall_status, fetch_status, last_error_stage)
     values ($1, jsonb_build_object('data', jsonb_build_object('url', $2::text)), 'failed', 'failed', 'fetch')`,
    [firstUser.id, pageUrl],
  );
  const saves = holdCloudCalls(cloud, "save-content-entity");
  await logic.initialize();
  await expect
    .poll(() => logic.state.failedUrlInboxEntries.map(({ url }) => url))
    .toEqual([pageUrl]);

  const finished = logic.retryFailedUrlInboxEntry(
    logic.state.failedUrlInboxEntries[0],
  );
  const { reply } = await saves.next();
  await logic.cleanup();
  reply.reject(new Error("Server unavailable"));

  await expect(finished).rejects.toThrow("Server unavailable");
  await expect
    .poll(() => reportsOf("failed-url-inbox"))
    .toEqual(["failed-url-inbox-retry"]);
  const { rows } = await sql.query(
    "select original_payload->'data'->>'url' as url from public.content_processing_requests where user_id = $1",
    [firstUser.id],
  );
  expect(rows).toEqual([{ url: pageUrl }]);
}, 30_000);

/** A search page with a mobile share in its address. */
async function openMobileShare() {
  const app = await setupSearchApp({ entitlements: buildTestEntitlements() });
  window.history.replaceState(
    null,
    "",
    `/?dataUrl=${encodeURIComponent(pageUrl)}`,
  );
  return { ...app, saves: holdCloudCalls(app.cloud, "save-content-entity") };
}

it("shows and reports a mobile share that fails after the page closes one time", async () => {
  const { logic, saves, reportsOf, shownErrors } = await openMobileShare();
  await logic.initialize();
  const { reply } = await saves.next();
  await logic.cleanup();
  reply.reject(new Error("Server unavailable"));

  await expect
    .poll(() => reportsOf("import-mobile-share"))
    .toEqual(["search:import-mobile-share"]);
  expect(shownErrors).toMatchObject([
    { errorCategory: "yellow", message: "Server unavailable" },
  ]);
}, 30_000);

it("does not show a failed mobile share to the next account", async () => {
  const {
    logic,
    globalLogic,
    second,
    secondUser,
    switchTo,
    saves,
    reportsOf,
    shownErrors,
  } = await openMobileShare();
  await logic.initialize();
  const { reply } = await saves.next();
  await switchTo(second);
  globalLogic.acceptAuthenticatedUser(secondUser);
  reply.reject(new Error("Server unavailable"));

  await expect
    .poll(() => reportsOf("import-mobile-share"))
    .toEqual(["search:import-mobile-share"]);
  expect(shownErrors).toEqual([]);
}, 30_000);
