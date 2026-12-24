import { expect, it, vi } from "vitest";
import type { SaveContentInput } from "@app/common/features/page-interactions/handlers/types";
import { buildTestEntitlements } from "@/features/global-ui-state/ui/test-fixtures/content-script-harness";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import {
  createDeferred,
  openSidebarView,
  PAGE_URL,
  settle,
} from "./test-fixtures/mobile-sidebar-page-harness";

/** The sidebar view with the real background. Only the server functions are doubles. */
async function openSidebar() {
  const shared = await setupSharedReadApp({
    entitlements: buildTestEntitlements(),
  });
  const savedUrls: (string | undefined)[] = [];
  shared.cloud.setMockResponse(
    "save-content-entity",
    async ({ data }: SaveContentInput) => {
      savedUrls.push("url" in data ? String(data.url) : undefined);
      return { ok: true, isNew: true, entity: data, entities: [data] };
    },
  );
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
    savedUrls,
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
  const { app, events, reports, savedUrls } = sidebar;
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
  expect(savedUrls).toEqual([]);
  expect(events.map(({ type }) => type)).not.toContain("showError");
}, 30_000);

it("saves the page after another sign-in for the next account", async () => {
  const sidebar = await openSidebar();
  const { app, savedUrls } = sidebar;
  app.pageHelper.getCurrentPageSaveRequest = () => ({ data: {} });
  app.openPage({ url: PAGE_URL, documentKey: "document-1" });
  app.startPageHelper();
  await sidebar.waitForPageOf(sidebar.firstUser.id);
  await sidebar.mountSidebar();
  await sidebar.signInSecondAccount();
  await sidebar.waitForPageOf(sidebar.secondUser.id);

  app.runCommand("savePage");
  await vi.waitFor(() => expect(savedUrls).toEqual([PAGE_URL]));
  await settle();
}, 30_000);
