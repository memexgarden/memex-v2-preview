import { expect, it, vi } from "vitest";
import { buildPageEntity } from "./test-fixtures/global-ui-harness";
import { setupSharedContentScriptApp } from "./test-fixtures/shared-read-app";

const PAGE_URL = "https://example.com/articles/save";
const SECOND_TITLE = "Page of the second account";

async function setup() {
  const app = await setupSharedContentScriptApp({ url: PAGE_URL });
  const { cloud, logic, secondUser, second, switchTo } = app;
  app.contentExtraction.setPageContent({
    cleanedHtml: "<html><body><p>Page body</p></body></html>",
    innerText: "Page body",
  });
  const pageId = logic.state.currentContentEntity;
  if (!pageId) throw new Error("The page did not load");
  const answer = Promise.withResolvers<unknown>();
  const save = vi.fn(() => answer.promise);
  cloud.setMockResponse("save-content-entity", save as never);
  const page = () => logic.state.contentEntities[pageId];
  return {
    ...app,
    answer,
    page,
    pageId,
    /** The page of the second account has the same ID as the page of the first. */
    changeAccount: async () => {
      await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
      await switchTo(second);
      logic.acceptAuthenticatedUser(secondUser);
      logic.addContentEntitiesToCache([
        buildPageEntity(pageId, { title: SECOND_TITLE, url: PAGE_URL }),
      ]);
    },
  };
}

it("does not show a saved page of an earlier account", async () => {
  const f = await setup();
  const page = f.page();
  if (!page) throw new Error("The page did not load");
  const saving = f.logic.saveUnsavedContentEntity(page);
  await f.changeAccount();
  const entity = buildPageEntity(f.pageId, { title: "First account" });
  f.answer.resolve({ entity, entities: [entity], isNew: true });
  await expect(saving).resolves.toMatchObject({ title: "First account" });
  expect(f.page()).toMatchObject({ title: SECOND_TITLE });
});

it("does not track a receipt of an earlier account", async () => {
  const f = await setup();
  const saving = f.logic.saveCurrentPage();
  expect(f.logic.state.pendingSearchEntries[f.pageId]?.loadState).toBe(
    "running",
  );
  await f.changeAccount();
  f.answer.resolve({ ok: true, processingRequestId: "request-1" });
  await saving;
  expect(f.page()).toMatchObject({ title: SECOND_TITLE });
  expect(f.page()).not.toHaveProperty("jobId");
  expect(f.logic.state.pendingSearchEntries).toEqual({});
});

it("reports a failed save of an earlier account and leaves the page alone", async () => {
  const f = await setup();
  const saving = f.logic.saveCurrentPageAndWait();
  await f.changeAccount();
  f.answer.reject(new Error("Save refused"));
  await expect(saving).rejects.toThrow("Save refused");
  expect(f.capturedErrors).toMatchObject([
    { options: { context: "global-ui-state:content-save" } },
  ]);
  expect(f.page()).toMatchObject({ title: SECOND_TITLE });
  expect(f.page()?.unsaved).not.toBe(true);
  expect(f.logic.state.pendingSearchEntries).toEqual({});
});

it("puts the unsaved page back when a step throws after the save", async () => {
  const f = await setup();
  const saving = f.logic.saveCurrentPageAndWait();
  const entity = buildPageEntity(f.pageId);
  f.answer.resolve({ entity, entities: [null], isNew: true });
  await expect(saving).rejects.toThrow();
  expect(f.page()?.unsaved).toBe(true);
  expect(f.logic.state.pendingSearchEntries).toEqual({});
});
