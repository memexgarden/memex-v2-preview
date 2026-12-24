import { expect, it, vi } from "vitest";
import { buildTestEntitlements } from "@/features/global-ui-state/ui/test-fixtures/content-script-harness";
import { buildPageEntity } from "@/features/global-ui-state/ui/test-fixtures/global-ui-harness";
import { holdCloudCalls } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { MOBILE_SHARE_EVENT_NAME } from "./mobile-share";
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
async function openMobileShare(...options: Parameters<typeof setupSearchApp>) {
  const app = await setupSearchApp(
    { entitlements: buildTestEntitlements(), ...options[0] },
    options[1],
  );
  window.history.replaceState(
    null,
    "",
    `/?dataUrl=${encodeURIComponent(pageUrl)}`,
  );
  return {
    ...app,
    saves: holdCloudCalls(app.cloud, "save-content-entity"),
    /** Tells the open page about a new share, as the mobile app does. */
    announceShare: () => {
      const event = document.createEvent("Event");
      event.initEvent(MOBILE_SHARE_EVENT_NAME);
      window.dispatchEvent(event);
    },
    /** Adds a share that the mobile app stored for the first account. */
    storeShare: (item: Record<string, unknown>) =>
      window.localStorage.setItem(
        "memex-mobile-pending-share-url",
        JSON.stringify({
          items: [{ ...item, recipientUserId: app.firstUser.id }],
        }),
      ),
  };
}

/** The answer of the server to the save of the shared page. */
const savedPage = () => {
  const entity = buildPageEntity(crypto.randomUUID(), { url: pageUrl });
  return { entity, entities: [entity], isNew: true };
};

const sharedImage = {
  kind: "image",
  value: "data:image/png;base64,iVBORw==",
  mimeType: "image/png",
  fileName: "photo.png",
};

it("imports a mobile share one time when the page opens again during the read of the share", async () => {
  const { logic, globalLogic, storeShare, announceShare } =
    await openMobileShare();
  const storedUrl = `${pageUrl}/abort`;
  const address = window.location.href;
  window.history.replaceState(null, "", "/");
  await logic.initialize();
  window.history.replaceState(null, "", address);
  storeShare({ kind: "url", value: storedUrl });

  announceShare();
  const closed = logic.cleanup();
  const openedAgain = logic.initialize();
  await Promise.all([closed, openedAgain]);
  await expect.poll(() => window.location.search).toBe("");
  await new Promise((resolve) => setTimeout(resolve, 200));

  const importedUrls = Object.values(
    globalLogic.state.pendingSearchEntries,
  ).map((entry) => entry.url);
  expect(importedUrls.toSorted()).toEqual([pageUrl, storedUrl].toSorted());
}, 30_000);

it("imports a mobile share when the page closes during the recipient read and opens again", async () => {
  // The profile of the user has not loaded, so the share asks the session.
  const {
    logic,
    globalLogic,
    services,
    saves,
    storeShare,
    announceShare,
    firstUser,
  } = await openMobileShare({ signedOut: true });
  window.history.replaceState(null, "", "/");
  await logic.initialize();
  storeShare({ kind: "url", value: pageUrl });
  const { getCurrentUser } = services.auth;
  const session = Promise.withResolvers<void>();
  const readSession = vi.fn(async () => {
    await session.promise;
    return getCurrentUser();
  });
  services.auth.getCurrentUser = readSession;

  announceShare();
  await vi.waitFor(() => expect(readSession).toHaveBeenCalled());
  await logic.cleanup();
  session.resolve();
  await new Promise((resolve) => setTimeout(resolve, 50));
  globalLogic.acceptAuthenticatedUser(firstUser);
  await logic.initialize();
  await saves.next();
  await new Promise((resolve) => setTimeout(resolve, 200));

  expect(saves.calls).toHaveLength(1);
}, 30_000);

it("imports the images of a mobile share after the page closes", async () => {
  const images: unknown[] = [];
  const { logic, saves, storeShare, firstUser, shownErrors } =
    await openMobileShare(undefined, {
      onImportSharedImages: async (files, userId) => {
        images.push([files.map(({ name }) => name), userId]);
      },
    });
  storeShare(sharedImage);
  await logic.initialize();
  const { reply } = await saves.next();
  await logic.cleanup();
  reply.resolve(savedPage());

  await expect.poll(() => images).toEqual([[["photo.png"], firstUser.id]]);
  expect(shownErrors).toEqual([]);
}, 30_000);

it("does not show a cancelled image of a closed page to the next account", async () => {
  const onImportSharedImages = vi.fn(async () => undefined);
  const app = await openMobileShare(undefined, { onImportSharedImages });
  app.storeShare({ ...sharedImage, placeholderId: "photo" });
  await app.logic.initialize();
  const { reply } = await app.saves.next();
  await app.logic.cleanup();
  await app.switchTo(app.second);
  app.globalLogic.acceptAuthenticatedUser(app.secondUser);
  reply.resolve(savedPage());
  await new Promise((resolve) => setTimeout(resolve, 200));

  expect(onImportSharedImages).not.toHaveBeenCalled();
  expect(app.shownErrors).toEqual([]);
}, 30_000);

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
