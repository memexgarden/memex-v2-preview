import { expect, it, onTestFinished, vi } from "vitest";
import type { XSyncStatus } from "@app/common/features/x-sync/types";
import {
  buildTestEntitlements,
  setupContentScriptLogicTest,
} from "@/features/global-ui-state/ui/test-fixtures/content-script-harness";
import {
  runOnTestServer,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { setupTwitterInteractions } from "./content-script-social-interactions";

runOnTestServer();

// Recorded X post from server/src/features/twitter/testing/fixtures.ts.
const TWEET_URL = "https://x.com/lennysan/status/2038284524535316686";

async function openXPage() {
  const app = await setupSharedReadApp({
    entitlements: buildTestEntitlements(),
  });
  (
    window as unknown as { happyDOM: { setURL(url: string): void } }
  ).happyDOM.setURL("https://x.com/home");
  const { logic, services, events } = await setupContentScriptLogicTest({
    url: "https://x.com/home",
    modules: app.modules,
    user: app.firstUser,
  });
  const asked = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<{ status: Partial<XSyncStatus> }>();
  onTestFinished(() => answer.resolve({ status: { connected: false } }));
  app.cloud.setMockResponse("manage-x-sync", () => {
    asked.resolve();
    return answer.promise;
  });
  const closed = new AbortController();
  const cleanups: (() => void | Promise<void>)[] = [];
  await setupTwitterInteractions({
    bgModules: app.bgModules,
    globalLogic: logic,
    services,
    logger: services.logger,
    isDisposed: () => closed.signal.aborted,
    addCleanup: (cleanup) => cleanups.push(cleanup),
  });
  await asked.promise;
  return {
    twitter: services.twitter,
    owner: app.first.user.id,
    savedPosts: async () => {
      const { rows } = await app.sql.query<{
        owner: string;
        type: string;
        post: string;
      }>(
        `select entry.user_id as owner, content.type, content.external_id as post
           from public.user_content_entities entry
           join public.content_entities content on content.id = entry.content_id
          where entry.user_id in ($1, $2)`,
        [app.first.user.id, app.second.user.id],
      );
      return rows;
    },
    sentSaves: () => app.paths.filter((path) => path === "save-content-entity"),
    failNextSave: (error: Error) => {
      app.cloud.setMockResponse("save-content-entity", async () => {
        throw error;
      });
    },
    failAccountReads: (error: Error) => {
      app.services.auth.getCurrentUser = () => Promise.reject(error);
    },
    getReports: () =>
      app.capturedErrors.flatMap((event) =>
        event.type === "captureError"
          ? [`${event.options?.context}: ${(event.error as Error).message}`]
          : [],
      ),
    getShownErrors: () =>
      events.filter(({ type }) => type === "showError").length,
    answerSyncStatus: (status: Partial<XSyncStatus>) =>
      answer.resolve({ status }),
    /** The page tells the content script that the person liked a post. */
    like: () =>
      services.twitter.events.emitDetached({
        type: "interaction",
        interaction: { url: TWEET_URL, saveType: "like" },
      }),
    /** A closed page UI gets no news of the sign-in. */
    signInSecondAccount: async () => {
      await app.switchTo(app.second);
      if (!closed.signal.aborted) logic.acceptAuthenticatedUser(app.secondUser);
    },
    /** The page UI closes; the background stays. */
    close: async () => {
      closed.abort();
      for (const cleanup of cleanups.toReversed()) await cleanup();
      await logic.cleanup();
    },
  };
}

async function expectOnlySave(
  page: Awaited<ReturnType<typeof openXPage>>,
  url: string,
) {
  await vi.waitFor(
    async () =>
      expect(await page.savedPosts()).toEqual([
        { owner: page.owner, type: "twitter", post: url.split("/").at(-1) },
      ]),
    { timeout: 10_000 },
  );
  expect(page.sentSaves()).toHaveLength(1);
}

it("saves a liked post when the page UI closes before the X sync status arrives", async () => {
  const page = await openXPage();
  page.like();
  await page.close();
  expect(await page.savedPosts()).toEqual([]);

  page.answerSyncStatus({ connected: false, enabled: false });

  await expectOnlySave(page, TWEET_URL);
}, 30_000);

it("leaves the post to X sync, also when the page UI closed before", async () => {
  const page = await openXPage();
  page.like();
  await page.close();

  page.answerSyncStatus({ connected: true, enabled: true });

  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(await page.savedPosts()).toEqual([]);
}, 30_000);

it("reports a save one time that fails after the page UI closed", async () => {
  const page = await openXPage();
  page.failNextSave(new Error("offline"));
  page.like();
  await page.close();

  page.answerSyncStatus({ connected: false, enabled: false });

  await vi.waitFor(() => expect(page.getReports()).toHaveLength(1));
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(page.getReports()).toEqual(["save-tweet-via-interaction: offline"]);
  expect(await page.savedPosts()).toEqual([]);
}, 30_000);

it("shows and reports a save that cannot confirm its account", async () => {
  const page = await openXPage();
  page.like();
  page.failAccountReads(new Error("no connection"));

  page.answerSyncStatus({ connected: false, enabled: false });

  await vi.waitFor(() => expect(page.getShownErrors()).toBe(1));
  expect(page.getReports()).toEqual([
    "save-tweet-via-interaction: no connection",
  ]);
  expect(await page.savedPosts()).toEqual([]);
}, 30_000);

it.each([
  { when: "while the page UI is open", closes: false },
  { when: "after the page UI closed", closes: true },
])(
  "does not save a liked post for an account that signs in $when",
  async ({ closes }) => {
    const page = await openXPage();
    page.like();
    if (closes) await page.close();
    await page.signInSecondAccount();

    page.answerSyncStatus({ connected: false, enabled: false });

    await vi.waitFor(() =>
      expect(page.getReports()).toEqual([
        "save-tweet-via-interaction: Your account changed. Check which account is signed in, then try again.",
      ]),
    );
    expect(await page.savedPosts()).toEqual([]);
    expect(page.getShownErrors()).toBe(0);
  },
  30_000,
);

// Recorded X post from site-script-saves.unit.test.ts.
const POST = "https://x.com/BecomingCritter/status/2042103586167955910";

async function repostAndClose(menu?: "open" | "confirmed") {
  const page = await openXPage();
  await page.twitter.initialize();
  const article = document.createElement("article");
  article.innerHTML = `<a href="${POST}"><time></time></a><button data-testid="retweet"></button>`;
  document.body.append(article);
  article.querySelector("button")!.click();
  if (menu) {
    const confirm = document.createElement("button");
    confirm.dataset.testid = "retweetConfirm";
    article.append(confirm);
    if (menu === "confirmed") {
      confirm.click();
      confirm.remove();
    } else {
      page.like();
    }
  }
  const closing = page.close();
  await page.twitter.cleanup();
  article.remove();
  await closing;
  return page;
}

it.each([
  { action: "a one-click repost", menu: undefined },
  { action: "an early confirmation", menu: "confirmed" },
] as const)(
  "saves $action once when the listener leaves before the menu check",
  async ({ menu }) => {
    const page = await repostAndClose(menu);
    page.answerSyncStatus({ connected: false, enabled: false });
    await expectOnlySave(page, POST);
  },
  30_000,
);

it("saves only the like when the page closes with a repost menu open", async () => {
  const page = await repostAndClose("open");
  page.answerSyncStatus({ connected: false, enabled: false });
  await expectOnlySave(page, TWEET_URL);
}, 30_000);

it("never saves a pending repost for the next account", async () => {
  const page = await repostAndClose();
  await page.signInSecondAccount();
  page.answerSyncStatus({ connected: false, enabled: false });
  await vi.waitFor(() =>
    expect(page.getReports()).toEqual([
      "save-tweet-via-interaction: Your account changed. Check which account is signed in, then try again.",
    ]),
  );
  expect(await page.savedPosts()).toEqual([]);
}, 30_000);
