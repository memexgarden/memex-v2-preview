import { onTestFinished, describe, expect, it, vi } from "vitest";
import type { ContentScriptRemoteInterface } from "@/features/core/live/content-script/types";
import { createRpcClient } from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
import { serveContentSaves } from "@/features/global-ui-state/ui/test-fixtures/content-save-server";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { PageInteractionsService } from "../services/page-interactions-service";
import type { PageInteractionsEvent } from "./types";

const SAVE = "save-content-entity";
const TAB_ID = 1;

/** The first account has two open tabs, with the real background and database. */
async function setup() {
  const app = await setupSharedReadApp();
  const server = serveContentSaves(app);
  const { pageInteractions } = app.modules;
  const tabs = [TAB_ID, TAB_ID + 1].map((id) => ({
    id,
    windowId: 1,
    title: "An open page",
    url: `https://example.com/${crypto.randomUUID()}`,
  }));
  const readTab = async (id: number) => tabs.find((tab) => tab.id === id);
  vi.spyOn(app.webExtAPIs.tabs, "get").mockImplementation(readTab as never);
  vi.spyOn(app.webExtAPIs.tabs, "query").mockResolvedValue(tabs as never);
  const browserPages = app.services.pageInteractions;
  // The test app lists one fixed tab, the real service reads the browser.
  browserPages.getCurrentWindowTabImportPreview = new PageInteractionsService({
    webExtAPIs: app.webExtAPIs,
    contentScriptRpcClient: createRpcClient<ContentScriptRemoteInterface>(
      new DirectRpcTransport(),
    ),
    logger: app.services.logger,
  }).getCurrentWindowTabImportPreview;
  browserPages.getPageEntityDataFromTab = async (id) => {
    const tab = await readTab(id);
    return { url: tab?.url, title: tab?.title, type: "web" };
  };
  browserPages.extractPageContentFromTabId = async () =>
    ({ cleanedHtml: "<p>Text</p>" }) as never;
  const events: PageInteractionsEvent[] = [];
  pageInteractions.events.listen((event) => {
    events.push(event);
  });
  return {
    ...app,
    ...server,
    tabs,
    events,
    browserPages,
    savedByFirst: () => server.savedTypes(app.first.user.id),
    savedBySecond: () => server.savedTypes(app.second.user.id),
  };
}

type TestApp = Awaited<ReturnType<typeof setup>>;

/** Holds the next answer of a browser call. */
function holdAnswerOf<Name extends string>(
  owner: Record<Name, (...args: never[]) => Promise<unknown>>,
  name: Name,
) {
  const reached = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  onTestFinished(() => release.resolve());
  const read = owner[name];
  owner[name] = async (...args) => {
    const answer = await read(...args);
    reached.resolve();
    await release.promise;
    return answer;
  };
  return { reached: reached.promise, release: release.resolve };
}

const saveCurrentPage = ({ modules }: TestApp) =>
  modules.pageInteractions.saveCurrentPage.call({
    rpcContext: { callingTabId: TAB_ID },
  } as never);

const saveTabs = ({ modules, tabs }: TestApp) =>
  modules.pageInteractions.saveCurrentWindowTabs({
    tabIds: tabs.map((tab) => tab.id),
  });

const saveTweet = ({ modules }: TestApp) =>
  modules.pageInteractions.saveTweetFromFeed({
    url: "https://x.com/a/status/12345",
    saveType: "like",
  });

const saveReel = ({ modules }: TestApp) =>
  modules.pageInteractions.saveFacebookReelFromFeed({
    url: "https://www.facebook.com/reel/1234567890",
    saveType: "like",
  });

async function retryFailedUrl({ modules, sql, first, tabs }: TestApp) {
  const { rows } = await sql.query<{ id: string }>(
    "insert into public.content_processing_requests(user_id,original_payload,overall_status) values ($1,$2,'failed') returning id",
    [first.user.id, JSON.stringify({ data: { url: tabs[0].url } })],
  );
  return modules.pageInteractions.retryFailedUrlInboxEntry({ id: rows[0].id });
}

/** The tag exists, so its read is the last step before the save. */
async function holdTagRead({ holdNext, storage, first }: TestApp) {
  await storage.pageInteractions.getOrCreateSpecialTagByType(
    first.user.id,
    "like",
  );
  return holdNext("user_tags");
}

const saves = [
  ["the current page", saveCurrentPage, ["web"]],
  ["the open tabs", saveTabs, ["web", "web"]],
  ["a post from the feed", saveTweet, ["twitter"]],
  ["a reel from the feed", saveReel, ["facebook"]],
  ["a failed URL again", retryFailedUrl, ["web"]],
] as const;

const waits = [
  [
    "the current page",
    "the tab is read",
    saveCurrentPage,
    ({ webExtAPIs }: TestApp) => holdAnswerOf(webExtAPIs.tabs as never, "get"),
  ],
  [
    "the current page",
    "the page text is read",
    saveCurrentPage,
    ({ browserPages }: TestApp) =>
      holdAnswerOf(browserPages as never, "extractPageContentFromTabId"),
  ],
  [
    "the open tabs",
    "the tabs are listed",
    saveTabs,
    ({ webExtAPIs }: TestApp) =>
      holdAnswerOf(webExtAPIs.tabs as never, "query"),
  ],
  [
    "the open tabs",
    "the pages are read",
    saveTabs,
    ({ browserPages }: TestApp) =>
      holdAnswerOf(browserPages as never, "getPageEntityDataFromTab"),
  ],
  ["a post from the feed", "its tag is read", saveTweet, holdTagRead],
  ["a reel from the feed", "its tag is read", saveReel, holdTagRead],
] as const;

describe("PageInteractionsBackgroundLogic", () => {
  it.each(saves)(
    "saves %s one time in its account",
    async (_name, save, types) => {
      const app = await setup();

      await save(app);

      expect(await app.savedByFirst()).toEqual(types);
      expect(app.calls.filter((name) => name === SAVE)).toHaveLength(1);
    },
  );

  it.each(waits)(
    "does not save %s in an account that signs in while %s",
    async (_name, _step, save, hold) => {
      const app = await setup();
      const step = await hold(app);
      const saving = save(app);
      await step.reached;
      await app.switchTo(app.second);
      step.release();

      await Promise.allSettled([saving]);
      expect(await app.savedBySecond()).toEqual([]);
      expect(await app.savedByFirst()).toEqual([]);
      expect(app.events).toEqual([]);
      await expect(saving).rejects.toThrow(/^Your account changed\.$/);
    },
  );

  it.each(saves)(
    "keeps the result of %s from an account that signs in during the request",
    async (_name, save, types) => {
      const app = await setup();
      const answer = app.holdAnswer(SAVE);
      const saving = save(app);
      await answer.reached;
      await app.switchTo(app.second);
      answer.release();

      await Promise.allSettled([saving]);
      expect(await app.savedByFirst()).toEqual(types);
      expect(await app.savedBySecond()).toEqual([]);
      expect(app.events).toEqual([]);
      await expect(saving).rejects.toThrow(/^Your account changed\.$/);
    },
  );
});
