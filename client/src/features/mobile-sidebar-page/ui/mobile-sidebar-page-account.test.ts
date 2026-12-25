import { expect, it, vi } from "vitest";
import { buildTestEntitlements } from "@/features/global-ui-state/ui/test-fixtures/content-script-harness";
import { watchCloudCalls } from "@/features/global-ui-state/ui/test-fixtures/cloud-call-watch";
import {
  answerOutside,
  runOnTestServer,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import {
  createDeferred,
  openSidebarView,
  PAGE_URL,
  settle,
} from "./test-fixtures/mobile-sidebar-page-harness";

runOnTestServer();

/** The sidebar view with the real background, server and database. */
async function openSidebar() {
  const shared = await setupSharedReadApp({
    entitlements: buildTestEntitlements(),
  });
  const { calls, saved } = watchCloudCalls(shared);
  await answerOutside({
    address: PAGE_URL,
    body: "<html><head><title>A story</title></head><body><main><p>The text of the story.</p></main></body></html>",
  });
  const sidebar = await openSidebarView(shared);
  const { globalLogic } = shared;
  const getCurrentPage = () => {
    const { contentEntities, currentContentEntity } = globalLogic.state;
    return currentContentEntity
      ? contentEntities[currentContentEntity]
      : undefined;
  };
  return {
    ...sidebar,
    calls,
    savedUrls: async (userId: string) =>
      (await saved(userId)).map(({ metadata }) => metadata.url),
    getCurrentPage,
    waitForPageOf: (userId: string) =>
      vi.waitFor(() => expect(getCurrentPage()?.user_id).toBe(userId), {
        timeout: 10_000,
      }),
    signInSecondAccount: async () => {
      await shared.switchTo(shared.second);
      globalLogic.acceptAuthenticatedUser(shared.secondUser);
    },
  };
}

it("shows the page of the next account after another sign-in", async () => {
  const sidebar = await openSidebar();
  sidebar.app.openPage({ url: PAGE_URL, documentKey: "document-1" });
  await sidebar.waitForPageOf(sidebar.firstUser.id);

  await sidebar.signInSecondAccount();

  await sidebar.waitForPageOf(sidebar.secondUser.id);
  expect(sidebar.globalLogic.state.pageReadyForStorageOps).toBe(true);
}, 30_000);

it("shows the page of the next account when the sign-in comes during the page load", async () => {
  const sidebar = await openSidebar();
  const lookup = sidebar.holdNext("content_entities");
  sidebar.app.openPage({ url: PAGE_URL, documentKey: "document-1" });
  await lookup.reached;

  await sidebar.signInSecondAccount();
  lookup.release();

  await sidebar.waitForPageOf(sidebar.secondUser.id);
}, 30_000);

it("does not save a page for the next account, and does not show that failure to it", async () => {
  const sidebar = await openSidebar();
  const { app, events, reports } = sidebar;
  const request = createDeferred<unknown>();
  app.pageHelper.getCurrentPageSaveRequest = () => request.promise;
  app.openPage({ url: PAGE_URL, documentKey: "document-1" });
  app.startPageHelper();
  await sidebar.waitForPageOf(sidebar.firstUser.id);
  await sidebar.mountSidebar();
  app.runCommand("savePage");
  await vi.waitFor(() =>
    expect(app.pageHelperCalls.map(({ method }) => method)).toContain(
      "getCurrentPageSaveRequest",
    ),
  );

  await sidebar.signInSecondAccount();
  request.resolve({ data: { author: "Ann" } });

  await vi.waitFor(() =>
    expect(reports()).toEqual([
      "mobile-sidebar:save-page: The page changed before it could be saved",
    ]),
  );
  expect(sidebar.calls).not.toContain("save-content-entity");
  expect(events.map(({ type }) => type)).not.toContain("showError");
}, 30_000);

it("saves the page after another sign-in for the next account", async () => {
  const sidebar = await openSidebar();
  const { app } = sidebar;
  app.pageHelper.getCurrentPageSaveRequest = () => ({ data: {} });
  app.openPage({ url: PAGE_URL, documentKey: "document-1" });
  app.startPageHelper();
  await sidebar.waitForPageOf(sidebar.firstUser.id);
  await sidebar.mountSidebar();
  await sidebar.signInSecondAccount();
  await sidebar.waitForPageOf(sidebar.secondUser.id);

  app.runCommand("savePage");
  await expect
    .poll(() => sidebar.savedUrls(sidebar.secondUser.id), { timeout: 10_000 })
    .toEqual([PAGE_URL]);
  expect(await sidebar.savedUrls(sidebar.firstUser.id)).toEqual([]);
  await settle();
}, 30_000);
