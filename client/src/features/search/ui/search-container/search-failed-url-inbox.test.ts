import { expect, it, onTestFinished } from "vitest";
import { installExpectedConsoleCallTracker } from "@app/common/features/core/utils/expected-console";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { SearchLogic } from "./logic";

const pageUrl = "https://developer.mozilla.org/en-US/docs/Web/API/AbortSignal";
const shareKeyUrl = "memexShareKey";

/** A signed-in dashboard with stored failed URLs in the real database. */
async function setupInbox(urls: string[]) {
  const app = await setupSharedReadApp();
  const { sql } = app;
  const userId = app.firstUser.id;
  for (const url of urls) {
    await sql.query(
      `insert into public.content_processing_requests
         (user_id, original_payload, overall_status, fetch_status, last_error_stage)
       values ($1, jsonb_build_object('data', jsonb_build_object('url', $2::text)), 'failed', 'failed', 'fetch')`,
      [userId, url],
    );
  }
  const logic = new SearchLogic({
    services: app.uiServices,
    bgModules: app.bgModules,
    globalLogic: app.globalLogic,
    initialInputs: {
      globalState: app.globalLogic.state,
      events: app.globalLogic.events,
      uiCapabilities: createAppUICapabilities(),
      displayContext: "dashboard",
    },
  });
  onTestFinished(async () => {
    await logic.cleanup();
    // The Logic sends its last search telemetry in a later task.
    await new Promise((resolve) => setTimeout(resolve));
  });
  return {
    ...app,
    logic,
    start: async () => {
      await logic.initialize();
      await expect
        .poll(() => logic.state.failedUrlInboxLoadState, { timeout: 5_000 })
        .toBe("success");
    },
    shownUrls: () => logic.state.failedUrlInboxEntries.map(({ url }) => url),
    storedUrls: async () => {
      const { rows } = await sql.query<{ url: string }>(
        "select original_payload->'data'->>'url' as url from public.content_processing_requests where user_id = $1 order by url",
        [userId],
      );
      return rows.map((row) => row.url);
    },
    inboxErrors: () =>
      app.capturedErrors.flatMap((event) =>
        event.type === "captureError" &&
        event.options?.context?.includes("failed-url-inbox")
          ? [event.options.context]
          : [],
      ),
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
