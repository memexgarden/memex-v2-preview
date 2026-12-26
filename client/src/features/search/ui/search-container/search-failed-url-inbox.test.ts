import { expect, it, onTestFinished, vi } from "vitest";
import { installExpectedConsoleCallTracker } from "@app/common/features/core/utils/expected-console";
import { runOnTestServer } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { setupSearchApp } from "./test-search-app";

runOnTestServer();

const pageUrl = "https://developer.mozilla.org/en-US/docs/Web/API/AbortSignal";
const nextPageUrl = "https://developer.mozilla.org/en-US/docs/Web/API/Event";
const shareKeyUrl = "memexShareKey";

/** A signed-in dashboard with stored failed URLs in the real database. */
async function setupInbox(
  urls: string[],
  options?: Parameters<typeof setupSearchApp>[0],
) {
  const app = await setupSearchApp(options);
  const { sql, logic } = app;
  const userId = app.firstUser.id;
  const insert = async (url: string, owner: string) => {
    await sql.query(
      `insert into public.content_processing_requests
         (user_id, original_payload, overall_status, fetch_status, last_error_stage)
       values ($1, jsonb_build_object('data', jsonb_build_object('url', $2::text)), 'failed', 'failed', 'fetch')`,
      [owner, url],
    );
  };
  for (const url of urls) await insert(url, userId);
  return {
    ...app,
    insert,
    start: async () => {
      await logic.initialize();
      await expect
        .poll(() => logic.state.failedUrlInboxLoadState, { timeout: 5_000 })
        .toBe("success");
    },
    shownUrls: () => logic.state.failedUrlInboxEntries.map(({ url }) => url),
    storedUrls: async (owner = userId) => {
      const { rows } = await sql.query<{ url: string }>(
        "select original_payload->'data'->>'url' as url from public.content_processing_requests where user_id = $1 order by url",
        [owner],
      );
      return rows.map((row) => row.url);
    },
    inboxErrors: () => app.reportsOf("failed-url-inbox"),
  };
}

it("removes an old share key entry and shows the failed URLs", async () => {
  const app = await setupInbox([shareKeyUrl, pageUrl]);

  await app.start();

  expect(app.shownUrls()).toEqual([pageUrl]);
  expect(await app.storedUrls()).toEqual([pageUrl]);
  expect(app.inboxErrors()).toEqual([]);
}, 30_000);

it("shows the failed URLs when the removal of an old share key entry fails", async () => {
  const consoleCalls = installExpectedConsoleCallTracker([
    { method: "error", messageIncludes: "Delete refused" },
  ]);
  onTestFinished(() => consoleCalls.restore());
  const app = await setupInbox([shareKeyUrl, pageUrl]);
  await app.sql.query(
    "create function public.refuse_delete() returns trigger language plpgsql as $$ begin raise exception 'Delete refused'; end $$",
  );
  await app.sql.query(
    "create trigger refuse_delete before delete on public.content_processing_requests for each row execute function public.refuse_delete()",
  );
  onTestFinished(async () => {
    await app.sql.query("drop function public.refuse_delete() cascade");
  });

  await app.start();

  expect(app.shownUrls()).toEqual([pageUrl]);
  expect(await app.storedUrls()).toEqual([pageUrl, shareKeyUrl]);
  expect(app.inboxErrors()).toEqual(["search-failed-url-inbox-cleanup"]);
}, 30_000);

it("shows the failed URL again when its retry reply cannot be used", async () => {
  const app = await setupInbox([pageUrl]);
  await app.start();
  const [entry] = app.logic.state.failedUrlInboxEntries;
  app.cloud.setMockResponse("save-content-entity", null);

  await expect(app.logic.retryFailedUrlInboxEntry(entry)).rejects.toThrow();

  expect(app.shownUrls()).toEqual([pageUrl]);
  expect(app.inboxErrors()).toEqual(["failed-url-inbox-retry"]);
}, 30_000);

const INBOX = "content_processing_requests";

it("shows the failed URLs when the user becomes known during the start", async () => {
  const app = await setupInbox([pageUrl], { signedOut: true });
  const read = app.holdNext(INBOX);
  await app.logic.initialize();

  app.globalLogic.acceptAuthenticatedUser(app.firstUser);
  read.release();

  await expect.poll(app.shownUrls).toEqual([pageUrl]);
  expect(app.logic.state.failedUrlInboxLoadState).toBe("success");
  expect(app.paths.filter((path) => path === INBOX)).toHaveLength(1);
}, 30_000);

it("shows each account only its own failed URLs", async () => {
  const app = await setupInbox([pageUrl]);
  await app.start();
  expect(app.shownUrls()).toEqual([pageUrl]);
  await app.insert(nextPageUrl, app.secondUser.id);

  await app.switchTo(app.second);
  app.globalLogic.acceptAuthenticatedUser(app.secondUser);

  expect(app.shownUrls()).toEqual([]);
  await expect.poll(app.shownUrls).toEqual([nextPageUrl]);
}, 30_000);

it("drops the failed URLs that arrive after an account change", async () => {
  const app = await setupInbox([pageUrl]);
  const read = app.holdNext(INBOX);
  await app.logic.initialize();
  await read.reached;

  await app.switchTo(app.second);
  app.globalLogic.acceptAuthenticatedUser(app.secondUser);
  await expect
    .poll(() => app.logic.state.failedUrlInboxLoadState)
    .toBe("success");
  read.release();
  await new Promise((resolve) => setTimeout(resolve, 100));

  expect(app.shownUrls()).toEqual([]);
}, 30_000);

it("reports a failed read once, and the next read shows the failed URLs", async () => {
  const app = await setupInbox([pageUrl]);
  const answerAgain = app.failRequests(INBOX);
  await app.logic.initialize();
  await expect
    .poll(() => app.logic.state.failedUrlInboxLoadState)
    .toBe("error");
  expect(app.inboxErrors()).toEqual(["search-failed-url-inbox-load-failed"]);

  answerAgain();
  app.globalLogic.events.emitDetached({ type: "queuedSavesReplayed" });

  await expect.poll(app.shownUrls).toEqual([pageUrl]);
  expect(app.logic.state.failedUrlInboxLoadState).toBe("success");
}, 30_000);

async function holdDiscard(app: Awaited<ReturnType<typeof setupInbox>>) {
  const auth = app.services.auth;
  const account = await auth.getCurrentUser();
  const discard = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  vi.spyOn(auth, "getCurrentUser").mockImplementationOnce(async () => {
    started.resolve();
    await discard.promise;
    return account;
  });
  return { started: started.promise, release: discard.resolve };
}

it("keeps the same failed URL in the next account when a discard is pending", async () => {
  const app = await setupInbox([pageUrl]);
  await app.insert(pageUrl, app.secondUser.id);
  await app.start();
  const [{ normalized_url }] = app.logic.state.failedUrlInboxEntries;
  const discard = await holdDiscard(app);
  const removal = app.logic.removeFailedUrlInboxEntry(normalized_url);
  await discard.started;
  await app.switchTo(app.second);
  app.globalLogic.acceptAuthenticatedUser(app.secondUser);
  await expect.poll(app.shownUrls).toEqual([pageUrl]);
  expect(app.logic.state.deletingFailedUrlInboxEntryIds).toEqual([]);
  discard.release();
  await removal;

  expect(await app.storedUrls(app.secondUser.id)).toEqual([pageUrl]);
  expect(app.inboxErrors()).toEqual(["failed-url-inbox-entry-deletion-failed"]);
  expect(app.shownUrls()).toEqual([pageUrl]);
  expect(app.shownErrors).toEqual([]);
}, 30_000);

it("finishes removing a failed URL after the search closes", async () => {
  const app = await setupInbox([pageUrl]);
  await app.start();
  const [{ id }] = app.logic.state.failedUrlInboxEntries;
  const discard = await holdDiscard(app);
  const removal = app.logic.removeFailedUrlInboxEntry(id);
  await discard.started;
  await app.logic.cleanup();
  discard.release();
  await removal;

  expect(await app.storedUrls()).toEqual([]);
  expect(app.inboxErrors()).toEqual([]);
}, 30_000);

it("keeps the entry when the discard sees a different account", async () => {
  const app = await setupInbox([pageUrl]);
  await app.start();
  const [{ id }] = app.logic.state.failedUrlInboxEntries;
  await app.switchTo(app.second);
  const otherAccount = await app.services.auth.getCurrentUser();
  await app.switchTo(app.first);
  vi.spyOn(app.services.auth, "getCurrentUser").mockResolvedValueOnce(
    otherAccount,
  );

  await app.logic.removeFailedUrlInboxEntry(id);

  expect(await app.storedUrls()).toEqual([pageUrl]);
  expect(app.shownUrls()).toEqual([pageUrl]);
  expect(app.inboxErrors()).toEqual(["failed-url-inbox-entry-deletion-failed"]);
  expect(app.shownErrors).toHaveLength(1);
}, 30_000);
