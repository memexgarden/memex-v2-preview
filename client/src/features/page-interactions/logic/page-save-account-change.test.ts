import { Effect } from "effect";
import { onTestFinished, describe, expect, it, vi } from "vitest";
import type { ContentScriptRemoteInterface } from "@/features/core/live/content-script/types";
import { createRpcClient } from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { PageInteractionsService } from "../services/page-interactions-service";
import type { PageInteractionsEvent } from "./types";

const SAVE = "save-content-entity";
const TAB_ID = 1;

type SaveInput =
  | { data: { url?: string }; responseMode?: "receipt" }
  | { items: { data: { url?: string } }[] }
  | { action: string; processingRequestId: string };

/**
 * A double of the save function that records the URLs that it accepts for each
 * account. The token of a request decides the account. A request without a
 * token gets the session that is active when it is sent.
 */
function recordSaveRequests({
  cloud,
  services,
  sql,
  first,
  second,
}: Awaited<ReturnType<typeof setupSharedReadApp>>) {
  const accepted: { userId: string; urls: (string | undefined)[] }[] = [];
  let answerHold: { reached: () => void; released: Promise<void> } | undefined;

  const accept = async (input: SaveInput, userId: string) => {
    if ("items" in input) {
      accepted.push({ userId, urls: input.items.map(({ data }) => data.url) });
      return {
        results: input.items.map(({ data }) => ({
          ok: true,
          isNew: true,
          entity: { ...data, id: crypto.randomUUID(), type: "web" },
        })),
      };
    }
    if ("data" in input) {
      accepted.push({ userId, urls: [input.data.url] });
      if (input.responseMode === "receipt")
        return { ok: true, processingRequestId: crypto.randomUUID() };
      const library = await sql.query<{ id: string }>(
        "select c.id from public.user_content_entities u join public.content_entities c on c.id = u.content_id where u.user_id = $1 and c.metadata->>'url' = $2",
        [userId, input.data.url],
      );
      const id = library.rows[0]?.id ?? crypto.randomUUID();
      const entity = { ...input.data, id, type: "web" };
      return { entity, entities: [entity], isNew: !library.rows[0] };
    }
    const { rows } = await sql.query<{ url: string }>(
      "select original_payload->'data'->>'url' as url from public.content_processing_requests where id = $1 and user_id = $2",
      [input.processingRequestId, userId],
    );
    if (!rows[0]) throw new Error("Failed save request is no longer retryable");
    accepted.push({ userId, urls: [rows[0].url] });
    const entity = { id: crypto.randomUUID(), type: "web", url: rows[0].url };
    return { entity, entities: [entity], isNew: true };
  };
  const answerOther = cloud.callFunction.bind(cloud) as (
    ...args: unknown[]
  ) => Promise<unknown>;
  const callFunction = async (
    name: string,
    input: SaveInput,
    options?: { accessToken?: string },
  ) => {
    if (name !== SAVE) return answerOther(name, input, options);
    const token = options?.accessToken;
    const userId = token
      ? [first, second].find((one) => one.access_token === token)?.user.id
      : (await services.auth.getCurrentUser())?.uid;
    if (!userId) throw new Error("The save request has no known account");
    const answer = await accept(input, userId);
    answerHold?.reached();
    await answerHold?.released;
    return answer;
  };
  vi.spyOn(cloud, "callFunction").mockImplementation(callFunction as never);

  return {
    accepted,
    /** Holds the answer of a request that the server has already accepted. */
    holdSaveAnswer: () => {
      const reached = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      onTestFinished(() => release.resolve());
      answerHold = { reached: reached.resolve, released: release.promise };
      return { reached: reached.promise, release: release.resolve };
    },
  };
}

/** The first account has two open tabs, with the real background and database. */
async function setup() {
  const app = await setupSharedReadApp();
  const server = recordSaveRequests(app);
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
    ...server,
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

const TWEET_URL = "https://x.com/a/status/12345";
const REEL_URL = "https://www.facebook.com/reel/1234567890";

const saveTweet = ({ modules }: TestApp) =>
  modules.pageInteractions.saveTweetFromFeed({
    url: TWEET_URL,
    saveType: "like",
  });

/** The save waits until the reel is in the library, so it is there before. */
async function saveReel({ modules, sql, first }: TestApp) {
  const { rows } = await sql.query<{ id: string }>(
    "insert into public.content_entities(type,external_id,metadata) values ('facebook',$1,jsonb_build_object('url',$2::text)) returning id",
    [crypto.randomUUID(), REEL_URL],
  );
  await sql.query(
    "insert into public.user_content_entities(user_id,content_id,content_type) values ($1,$2,'facebook')",
    [first.user.id, rows[0].id],
  );
  return modules.pageInteractions.saveFacebookReelFromFeed({
    url: REEL_URL,
    saveType: "like",
  });
}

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
  ["the current page", saveCurrentPage, ({ tabs }: TestApp) => [tabs[0].url]],
  [
    "the open tabs",
    saveTabs,
    ({ tabs }: TestApp) => tabs.map((tab) => tab.url),
  ],
  ["a post from the feed", saveTweet, () => [TWEET_URL]],
  ["a reel from the feed", saveReel, () => [REEL_URL]],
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

      expect(app.accepted).toEqual([
        { userId: app.first.user.id, urls: urls(app) },
      ]);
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
      expect(app.accepted).toEqual([]);
      expect(app.events).toEqual([]);
      await expect(saving).rejects.toThrow(/^Your account changed\.$/);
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
      expect(app.accepted).toEqual([
        { userId: app.first.user.id, urls: urls(app) },
      ]);
      expect(app.events).toEqual([]);
      await expect(saving).rejects.toThrow(/^Your account changed\.$/);
    },
  );
});
