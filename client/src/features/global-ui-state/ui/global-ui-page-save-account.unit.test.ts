import { expect, it } from "vitest";
import { watchCloudCalls } from "./test-fixtures/cloud-call-watch";
import { buildPageEntity } from "./test-fixtures/global-ui-harness";
import {
  answerOutside,
  runOnTestServer,
  setupSharedContentScriptApp,
} from "./test-fixtures/shared-read-app";

runOnTestServer();

const SAVE = "save-content-entity";
const SECOND_TITLE = "Page of the second account";

async function setup() {
  const url = `https://example.com/articles/${crypto.randomUUID()}`;
  await answerOutside({
    address: url,
    body: "<html><head><title>First account</title></head><body><main><p>Page body</p></main></body></html>",
  });
  const app = await setupSharedContentScriptApp({ url });
  const { logic, secondUser, second, switchTo } = app;
  app.contentExtraction.setPageContent({
    cleanedHtml: "<html><body><p>Page body</p></body></html>",
    innerText: "Page body",
  });
  const pageId = logic.state.currentContentEntity;
  if (!pageId) throw new Error("The page did not load");
  const { holdRequest, saved } = watchCloudCalls(app);
  const save = holdRequest(SAVE);
  const page = () => logic.state.contentEntities[pageId];
  return {
    ...app,
    save,
    url,
    storedUrls: async (userId: string) =>
      (await saved(userId)).map(({ metadata }) => metadata.url),
    page,
    pageId,
    /** The page of the second account has the same ID as the page of the first. */
    changeAccount: async () => {
      await save.reached;
      await switchTo(second);
      logic.acceptAuthenticatedUser(secondUser);
      logic.addContentEntitiesToCache([
        buildPageEntity(pageId, { title: SECOND_TITLE, url }),
      ]);
    },
  };
}

it("does not show a saved page of an earlier account", async () => {
  const f = await setup();
  const page = f.page();
  if (!page) throw new Error("The page did not load");
  const saving = f.logic.saveUnsavedContentEntity({ ...page, url: f.url });
  await f.changeAccount();
  f.save.release();
  await expect(saving).rejects.toThrow("Your account changed.");
  expect(await f.storedUrls(f.firstUser.id)).toEqual([f.url]);
  expect(await f.storedUrls(f.secondUser.id)).toEqual([]);
  expect(f.page()).toMatchObject({ title: SECOND_TITLE });
});

it("does not track a receipt of an earlier account", async () => {
  const f = await setup();
  const saving = f.logic.saveCurrentPage();
  expect(f.logic.state.pendingSearchEntries[f.pageId]?.loadState).toBe(
    "running",
  );
  await f.changeAccount();
  f.save.release();
  await saving;
  expect(f.page()).toMatchObject({ title: SECOND_TITLE });
  expect(f.page()).not.toHaveProperty("jobId");
  expect(f.logic.state.pendingSearchEntries).toEqual({});
});

it("reports a failed save of an earlier account and leaves the page alone", async () => {
  const f = await setup();
  const saving = f.logic.saveUnsavedContentEntity(f.page()!);
  await f.changeAccount();
  f.save.fail(new Error("Save refused"));
  await expect(saving).rejects.toThrow("Save refused");
  expect(f.capturedErrors).toMatchObject([
    { options: { context: "global-ui-state:content-save" } },
  ]);
  expect(f.page()).toMatchObject({ title: SECOND_TITLE });
  expect(f.page()?.unsaved).not.toBe(true);
});

it("puts the unsaved page back when a step throws after the save", async () => {
  const f = await setup();
  const entity = buildPageEntity(f.pageId);
  f.cloud.callFunction = (async () => ({
    entity,
    entities: [null],
    isNew: true,
  })) as never;
  const saving = f.logic.saveUnsavedContentEntity(f.page()!);
  await expect(saving).rejects.toThrow();
  expect(f.page()?.unsaved).toBe(true);
});
