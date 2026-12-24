import { expect, it, onTestFinished, vi } from "vitest";
import type { SaveContentInput } from "@app/common/features/page-interactions/handlers/types";
import type { XSyncStatus } from "@app/common/features/x-sync/types";
import {
  buildTestEntitlements,
  setupContentScriptLogicTest,
} from "@/features/global-ui-state/ui/test-fixtures/content-script-harness";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { setupTwitterInteractions } from "./content-script-social-interactions";

const TWEET_URL = "https://x.com/memex/status/11";

/** The X page with the real background. Only the server functions are doubles. */
async function openXPage() {
  const app = await setupSharedReadApp({
    entitlements: buildTestEntitlements(),
  });
  (
    window as unknown as { happyDOM: { setURL(url: string): void } }
  ).happyDOM.setURL("https://x.com/home");
  const { logic, services } = await setupContentScriptLogicTest({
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
  const savedUrls: string[] = [];
  app.cloud.setMockResponse(
    "save-content-entity",
    async ({ data }: SaveContentInput) => {
      savedUrls.push("url" in data ? String(data.url) : "");
      return { processingRequestId: crypto.randomUUID() };
    },
  );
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
    savedUrls,
    getLoggedErrors: () =>
      services.logger.entries.flatMap(({ level, fields }) =>
        level === "error" ? [(fields?.error as Error).message] : [],
      ),
    answerSyncStatus: (status: Partial<XSyncStatus>) =>
      answer.resolve({ status }),
    /** The page tells the content script that the person liked a post. */
    like: () =>
      services.twitter.events.emitDetached({
        type: "interaction",
        interaction: { url: TWEET_URL, saveType: "like" },
      }),
    signInSecondAccount: async () => {
      await app.switchTo(app.second);
      logic.acceptAuthenticatedUser(app.secondUser);
    },
    /** The page UI closes; the background stays. */
    close: async () => {
      closed.abort();
      for (const cleanup of cleanups.toReversed()) await cleanup();
      await logic.cleanup();
    },
  };
}

it("saves a liked post when the page UI closes before the X sync status arrives", async () => {
  const page = await openXPage();
  page.like();
  await page.close();
  expect(page.savedUrls).toEqual([]);

  page.answerSyncStatus({ connected: false, enabled: false });

  await vi.waitFor(() => expect(page.savedUrls).toEqual([TWEET_URL]));
}, 30_000);

it("leaves the post to X sync, also when the page UI closed before", async () => {
  const page = await openXPage();
  page.like();
  await page.close();

  page.answerSyncStatus({ connected: true, enabled: true });

  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(page.savedUrls).toEqual([]);
}, 30_000);

it("does not save a post for an account that signed in after the like", async () => {
  const page = await openXPage();
  page.like();
  await page.signInSecondAccount();

  page.answerSyncStatus({ connected: false, enabled: false });

  await vi.waitFor(() =>
    expect(page.getLoggedErrors()).toEqual([
      "The account changed before the save",
    ]),
  );
  expect(page.savedUrls).toEqual([]);
}, 30_000);
