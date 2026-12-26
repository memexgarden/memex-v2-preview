import { expect, it, vi } from "vitest";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { buildTestEntitlements } from "@/features/global-ui-state/ui/test-fixtures/content-script-harness";
import { uploadDashboardDroppedFiles } from "@/features/dashboard/ui/dashboard-dropped-files-upload";
import {
  ONE_PIXEL_PNG,
  watchCloudCalls,
} from "@/features/global-ui-state/ui/test-fixtures/cloud-call-watch";
import {
  answerOutside,
  holdCloudCalls,
  runOnTestServer,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { MOBILE_SHARE_EVENT_NAME } from "./mobile-share";
import { setupSearchApp } from "./test-search-app";
import { fixtureResults } from "./test-search-logic";

runOnTestServer();

const pageUrl = "https://developer.mozilla.org/en-US/docs/Web/API/AbortSignal";
const storedUrl = `${pageUrl}/abort`;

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
  const { logic, webExtAPIs, reportsOf } = await setupSearchApp();
  await logic.initialize();
  const save = holdBrowserCall(webExtAPIs.storage.local, "set");

  logic.toggleFilters();
  await save.started;
  await logic.cleanup();
  save.fail(new Error("Storage is full"));

  await expect
    .poll(() => reportsOf("dashboard-preferences"))
    .toEqual(["search-dashboard-preferences-save-failed"]);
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

/** A search page of the dashboard with a mobile share in its address. */
async function openMobileShare(options?: Parameters<typeof setupSearchApp>[0]) {
  let app: Awaited<ReturnType<typeof setupSearchApp>>;
  app = await setupSearchApp(
    { entitlements: buildTestEntitlements(), ...options },
    {
      onImportSharedImages: (files, userId) =>
        runBoundaryEffect(
          uploadDashboardDroppedFiles(
            {
              bgModules: app.bgModules,
              globalLogic: app.globalLogic,
              getEvents: () => app.globalLogic.events,
              addActiveImageUploads: () => {},
              removeActiveImageUploads: () => {},
            },
            files,
            userId,
          ),
        ),
    },
  );
  const server = watchCloudCalls(app);
  for (const address of [pageUrl, storedUrl])
    await answerOutside({
      address,
      body: "<html><head><title>AbortSignal</title></head><body><main><p>Aborts a request.</p></main></body></html>",
    });
  window.history.replaceState(
    null,
    "",
    `/?dataUrl=${encodeURIComponent(pageUrl)}`,
  );
  return {
    ...app,
    ...server,
    pageSaves: () =>
      server.calls.filter((name) => name === "save-content-entity").length,
    savedUrls: async (userId: string) =>
      (await server.saved(userId)).map(({ metadata }) => metadata.url),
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

const sharedImage = {
  kind: "image",
  value: `data:image/png;base64,${ONE_PIXEL_PNG.bytes}`,
  mimeType: ONE_PIXEL_PNG.mimeType,
  fileName: "photo.png",
};

it("imports a mobile share one time when the page opens again during the read of the share", async () => {
  const { logic, storeShare, announceShare, firstUser, pageSaves, savedUrls } =
    await openMobileShare();
  const address = window.location.href;
  window.history.replaceState(null, "", "/");
  await logic.initialize();
  window.history.replaceState(null, "", address);
  storeShare({ kind: "url", value: storedUrl });

  announceShare();
  const closed = logic.cleanup();
  const openedAgain = logic.initialize();
  await Promise.all([closed, openedAgain]);
  await expect.poll(pageSaves).toBe(2);
  await new Promise((resolve) => setTimeout(resolve, 200));

  expect(pageSaves()).toBe(2);
  await expect
    .poll(async () => (await savedUrls(firstUser.id)).toSorted())
    .toEqual([pageUrl, storedUrl].toSorted());
}, 30_000);

it("keeps a mobile share when the recipient read fails", async () => {
  const {
    logic,
    globalLogic,
    services,
    savedUrls,
    storeShare,
    announceShare,
    firstUser,
  } = await openMobileShare({ signedOut: true });
  window.history.replaceState(null, "", "/");
  await logic.initialize();
  storeShare({ kind: "url", value: pageUrl });
  const readSession = vi
    .spyOn(services.auth, "getCurrentUser")
    .mockRejectedValue(new TypeError("Failed to fetch"));

  announceShare();
  await vi.waitFor(() => expect(readSession).toHaveBeenCalled());
  await new Promise((resolve) => setTimeout(resolve, 50));
  await logic.cleanup();
  readSession.mockRestore();
  globalLogic.acceptAuthenticatedUser(firstUser);
  await logic.initialize();
  await expect.poll(() => savedUrls(firstUser.id)).toEqual([pageUrl]);
});

it("imports a mobile share when the page closes during the recipient read and opens again", async () => {
  // The profile of the user has not loaded, so the share asks the session.
  const {
    logic,
    globalLogic,
    services,
    pageSaves,
    savedUrls,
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
  await expect.poll(() => savedUrls(firstUser.id)).toEqual([pageUrl]);
  await new Promise((resolve) => setTimeout(resolve, 200));

  expect(pageSaves()).toBe(1);
}, 30_000);

it("imports the images of a mobile share after the page closes", async () => {
  const { logic, holdAnswer, saved, storeShare, firstUser, shownErrors } =
    await openMobileShare();
  const pageSave = holdAnswer("save-content-entity");
  storeShare(sharedImage);
  await logic.initialize();
  await pageSave.reached;
  await logic.cleanup();
  pageSave.release();

  await expect
    .poll(() => saved(firstUser.id))
    .toMatchObject([
      { type: "image", metadata: { description: "photo.png" } },
      { type: "web", metadata: { url: pageUrl } },
    ]);
  expect(shownErrors).toEqual([]);
}, 30_000);

it("imports the image of a mobile share when its URL fails", async () => {
  const {
    logic,
    holdRequest,
    savedTypes,
    storeShare,
    firstUser,
    reportsOf,
    shownErrors,
  } = await openMobileShare();
  const pageSave = holdRequest("save-content-entity");
  storeShare(sharedImage);
  await logic.initialize();
  await pageSave.reached;
  pageSave.fail(new Error("Server unavailable"));

  await expect.poll(() => savedTypes(firstUser.id)).toEqual(["image"]);
  await expect
    .poll(() => reportsOf("import-mobile-share"))
    .toEqual(["search:import-mobile-share"]);
  expect(shownErrors).toMatchObject([
    { errorCategory: "red", message: "Server unavailable" },
  ]);
}, 30_000);

it("does not show a cancelled image of a closed page to the next account", async () => {
  const app = await openMobileShare();
  const pageSave = app.holdAnswer("save-content-entity");
  app.storeShare({ ...sharedImage, placeholderId: "photo" });
  await app.logic.initialize();
  await pageSave.reached;
  await app.logic.cleanup();
  await app.switchTo(app.second);
  app.globalLogic.acceptAuthenticatedUser(app.secondUser);
  pageSave.release();
  await new Promise((resolve) => setTimeout(resolve, 200));

  expect(app.calls).not.toContain("upload-image");
  await expect.poll(() => app.savedTypes(app.firstUser.id)).toEqual(["web"]);
  expect(await app.savedTypes(app.secondUser.id)).toEqual([]);
  expect(app.shownErrors).toEqual([]);
}, 30_000);

it("shows and reports a mobile share that fails after the page closes one time", async () => {
  const { logic, holdRequest, reportsOf, shownErrors } =
    await openMobileShare();
  const pageSave = holdRequest("save-content-entity");
  await logic.initialize();
  await pageSave.reached;
  await logic.cleanup();
  pageSave.fail(new Error("Server unavailable"));

  await expect
    .poll(() => reportsOf("import-mobile-share"))
    .toEqual(["search:import-mobile-share"]);
  expect(shownErrors).toMatchObject([
    { errorCategory: "red", message: "Server unavailable" },
  ]);
}, 30_000);

it("does not show a failed mobile share to the next account", async () => {
  const {
    logic,
    globalLogic,
    second,
    secondUser,
    switchTo,
    holdRequest,
    reportsOf,
    shownErrors,
  } = await openMobileShare();
  const pageSave = holdRequest("save-content-entity");
  await logic.initialize();
  await pageSave.reached;
  await switchTo(second);
  globalLogic.acceptAuthenticatedUser(secondUser);
  pageSave.fail(new Error("Server unavailable"));

  await expect
    .poll(() => reportsOf("import-mobile-share"))
    .toEqual(["search:import-mobile-share"]);
  expect(shownErrors).toEqual([]);
}, 30_000);
