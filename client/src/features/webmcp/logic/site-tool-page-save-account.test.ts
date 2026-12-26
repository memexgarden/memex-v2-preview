import { Effect } from "effect";
import { expect, it, vi } from "vitest";
import { watchCloudCalls } from "@/features/global-ui-state/ui/test-fixtures/cloud-call-watch";
import {
  answerOutside,
  runOnTestServer,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import type { WebMcpToolDefinition } from "../services/types";
import { ContentPageSiteToolsLogic } from "./content-page-site-tools-logic";

runOnTestServer();

const TAB_ID = 1;

/** The page tools with the real background, server and database, in one tab. */
async function setup() {
  const app = await setupSharedReadApp();
  const { saved } = watchCloudCalls(app);
  const tab = { id: TAB_ID, url: `https://example.com/${crypto.randomUUID()}` };
  await answerOutside({
    address: tab.url,
    body: "<html><head><title>An open page</title></head><body><main><p>Text</p></main></body></html>",
  });
  vi.spyOn(app.webExtAPIs.tabs, "get").mockImplementation(
    (async () => tab) as never,
  );
  const browserPages = app.services.pageInteractions;
  browserPages.getPageEntityDataFromTab = () =>
    Effect.succeed({ url: tab.url, title: "An open page", type: "web" });
  browserPages.extractPageContentFromTabId = () =>
    Effect.succeed({ cleanedHtml: "<p>Text</p>", innerText: "Text" });
  const { pageInteractions } = app.modules;
  let tools: WebMcpToolDefinition[] = [];
  new ContentPageSiteToolsLogic({
    document,
    window,
    registration: {
      mount: (mounted) => {
        tools = mounted;
      },
      unmount: () => {},
    },
    services: app.uiServices,
    bgModules: {
      ...app.bgModules,
      pageInteractions: {
        ...app.bgModules.pageInteractions,
        saveCurrentPage: (options) =>
          pageInteractions.saveCurrentPage.call(
            { rpcContext: { callingTabId: TAB_ID } } as never,
            options,
          ),
      },
    },
    videoMetadata: {
      findCurrentTweetVideoElement: () => null,
      extractVideoMetadata: () => ({}) as never,
      getVideoTranscriptionLookupKeys: () => [],
    },
    getUserId: () => app.globalLogic.state.user?.id,
    highlightPassages: async () => [],
  }).mount();
  const savePage = tools.find(
    ({ name }) => name === "memex_save_current_page",
  )!;
  return {
    ...app,
    url: tab.url,
    save: () => savePage.execute({ waitForEnrichment: false }),
    savedUrls: async (user: { id: string }) =>
      (await saved(user.id)).map(({ metadata }) => metadata.url),
  };
}

it("saves the page for the account of the page", async () => {
  const app = await setup();
  await app.save();
  await expect
    .poll(() => app.savedUrls(app.firstUser), { timeout: 10_000 })
    .toEqual([app.url]);
}, 30_000);

it("does not save the page in an account that the page does not know yet", async () => {
  const app = await setup();
  await app.switchTo(app.second);
  expect(app.globalLogic.state.user?.id).toBe(app.firstUser.id);

  const saving = app.save();
  await Promise.allSettled([saving]);

  expect(await app.savedUrls(app.secondUser)).toEqual([]);
  expect(await app.savedUrls(app.firstUser)).toEqual([]);
  await expect(saving).rejects.toThrow("Your account changed.");
}, 30_000);
