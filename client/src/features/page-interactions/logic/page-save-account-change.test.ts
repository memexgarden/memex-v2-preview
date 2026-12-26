import { Effect } from "effect";
import { onTestFinished, describe, expect, it, vi } from "vitest";
import type { ContentScriptRemoteInterface } from "@/features/core/live/content-script/types";
import { createRpcClient } from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
import { watchCloudCalls } from "@/features/global-ui-state/ui/test-fixtures/cloud-call-watch";
import {
  answerOutside,
  runOnTestServer,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { PageInteractionsService } from "../services/page-interactions-service";
import type { PageInteractionsEvent } from "./types";

runOnTestServer();

const SAVE = "save-content-entity";
const TAB_ID = 1;

/** The first account has two open tabs, with the real background, server and database. */
async function setup() {
  const app = await setupSharedReadApp();
  const { calls, holdAnswer, saved } = watchCloudCalls(app);
  const { pageInteractions } = app.modules;
  const tabs = [TAB_ID, TAB_ID + 1].map((id) => ({
    id,
    windowId: 1,
    title: "An open page",
    url: `https://example.com/${crypto.randomUUID()}`,
  }));
  for (const { url } of tabs)
    await answerOutside({
      address: url,
      body: "<html><head><title>An open page</title></head><body><main><p>Text</p></main></body></html>",
    });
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
  const pageReads = {
    getPageData: async (id: number) => {
      const tab = await readTab(id);
      return { url: tab?.url, title: tab?.title, type: "web" as const };
    },
    getPageText: async (_id: number) => ({
      cleanedHtml: "<p>Text</p>",
      innerText: "Text",
    }),
  };
  browserPages.getPageEntityDataFromTab = (id) =>
    Effect.promise(() => pageReads.getPageData(id));
  browserPages.extractPageContentFromTabId = (id) =>
    Effect.promise(() => pageReads.getPageText(id));
  const events: PageInteractionsEvent[] = [];
  pageInteractions.events.listen((event) => {
    events.push(event);
  });
  return {
    ...app,
    holdSaveAnswer: () => holdAnswer(SAVE),
    saveRequests: () => calls.filter((name) => name === SAVE),
    /** The addresses in the library of each account. A post only has an ID. */
    storedUrls: async () => {
      const urlsOf = async (userId: string) =>
        (await saved(userId))
          .map(({ metadata, externalId }) => metadata.url ?? externalId)
          .toSorted();
      return {
        first: await urlsOf(app.first.user.id),
        second: await urlsOf(app.second.user.id),
      };
    },
    tabs,
    events,
    pageReads,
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

const TWEET_ID = "12345";
const TWEET_URL = `https://x.com/a/status/${TWEET_ID}`;
// The server has a recorded answer of Facebook for this reel.
const REEL_ID = "1352911250208040";
const REEL_URL = `https://www.facebook.com/reel/${REEL_ID}`;

const saveTweet = ({ modules }: TestApp) =>
  modules.pageInteractions.saveTweetFromFeed({
    url: TWEET_URL,
    saveType: "like",
  });

const saveReel = ({ modules }: TestApp) =>
  modules.pageInteractions.saveFacebookReelFromFeed({
    url: REEL_URL,
    saveType: "like",
  });

async function retryFailedUrl({ modules, sql, first, tabs }: TestApp) {
  const { rows } = await sql.query<{ id: string }>(
    "insert into public.content_processing_requests(user_id,original_payload,overall_status,fetch_status,last_error_stage) values ($1,$2,'failed','failed','fetch') returning id",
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
  ["the current page", saveCurrentPage, ({ tabs }: TestApp) => [tabs[0].url]],
  [
    "the open tabs",
    saveTabs,
    ({ tabs }: TestApp) => tabs.map((tab) => tab.url),
  ],
  ["a post from the feed", saveTweet, () => [TWEET_ID]],
  ["a reel from the feed", saveReel, () => [`fb:reel:${REEL_ID}`]],
  ["a failed URL again", retryFailedUrl, ({ tabs }: TestApp) => [tabs[0].url]],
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
    ({ pageReads }: TestApp) => holdAnswerOf(pageReads, "getPageText"),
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
    ({ pageReads }: TestApp) => holdAnswerOf(pageReads, "getPageData"),
  ],
  ["a post from the feed", "its tag is read", saveTweet, holdTagRead],
  ["a reel from the feed", "its tag is read", saveReel, holdTagRead],
] as const;

describe("PageInteractionsBackgroundLogic", () => {
  it.each(saves)(
    "sends %s one time for its account",
    async (_name, save, urls) => {
      const app = await setup();

      await save(app);

      await expect
        .poll(app.storedUrls, { timeout: 10_000 })
        .toEqual({ first: urls(app).toSorted(), second: [] });
      expect(app.saveRequests()).toHaveLength(1);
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
      expect(app.saveRequests()).toEqual([]);
      expect((await app.storedUrls()).second).toEqual([]);
      expect(app.events).toEqual([]);
      await expect(saving).rejects.toThrow(
        /^Your account changed\. Check which account is signed in, then try again\.$/,
      );
    },
  );

  it.each(saves)(
    "keeps the result of %s from an account that signs in during the request",
    async (_name, save, urls) => {
      const app = await setup();
      const answer = app.holdSaveAnswer();
      const saving = save(app);
      await answer.reached;
      await app.switchTo(app.second);
      answer.release();

      await Promise.allSettled([saving]);
      await expect
        .poll(app.storedUrls, { timeout: 10_000 })
        .toEqual({ first: urls(app).toSorted(), second: [] });
      expect(app.saveRequests()).toHaveLength(1);
      expect(app.events).toEqual([]);
      await expect(saving).rejects.toThrow(
        /^Your account changed\. Check which account is signed in, then try again\.$/,
      );
    },
  );
});
