import { expect, it, onTestFinished, vi } from "vitest";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";

const TAB_ID = 7;
const SELECTOR_ID = "selector-1";

type NotesLoadState = "running" | "success";

/** A saved page of the first account, and the content script of its new tab. */
async function setup(readNotes: () => Promise<NotesLoadState>) {
  const app = await setupSharedReadApp();
  const { sql, first, modules, services, webExtAPIs } = app;
  const { rows } = await sql.query<{ id: string }>(
    "insert into public.content_entities(type,external_id,metadata) values ('web',$1,jsonb_build_object('url','https://example.com/article')) returning id",
    [crypto.randomUUID()],
  );
  const contentId = rows[0].id;
  await sql.query(
    "insert into public.user_content_entities(user_id,content_id,content_type) values ($1,$2,'web')",
    [first.user.id, contentId],
  );
  webExtAPIs.tabs.create = vi.fn(async () => ({ id: TAB_ID })) as never;
  const getNotesLoadState = vi.fn(readNotes);
  const scrollTo = vi.fn(async () => undefined);
  const { pageInteractions } = modules;
  const { deps } = pageInteractions as unknown as {
    deps: { contentScriptRpcClient: unknown };
  };
  deps.contentScriptRpcClient = () => ({
    notes: { getNotesLoadState },
    ui: { anchorAndScrollToSelector: scrollTo },
  });
  const captureError = vi.spyOn(services.errorHandling, "captureError");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  return {
    pageInteractions,
    getNotesLoadState,
    scrollTo,
    captureError,
    open: () =>
      pageInteractions.openPageAndScrollToSelector({
        contentId,
        selectorId: SELECTOR_ID,
      }),
    waitForReads: (count: number) =>
      vi.waitFor(async () => {
        await vi.advanceTimersByTimeAsync(200);
        expect(getNotesLoadState.mock.calls.length).toBeGreaterThanOrEqual(
          count,
        );
      }),
  };
}

it("scrolls to the highlight when the notes of the page are ready", async () => {
  let reads = 0;
  const app = await setup(async () => {
    reads += 1;
    if (reads === 1) throw new Error("No content script yet");
    return reads === 2 ? "running" : "success";
  });
  const opening = app.open();
  await app.waitForReads(3);

  await opening;

  expect(app.scrollTo).toHaveBeenCalledExactlyOnceWith({
    contentId: SELECTOR_ID,
  });
});

it("leaves the report of a page without notes to its caller", async () => {
  const app = await setup(async () => "running");
  const opening = Promise.allSettled([app.open()]);
  await app.waitForReads(20);
  await vi.advanceTimersByTimeAsync(200);

  const [result] = await opening;

  expect(result).toMatchObject({
    status: "rejected",
    reason: {
      message: `Content script or notes not ready in tab ${TAB_ID} after retries`,
    },
  });
  expect(app.captureError).not.toHaveBeenCalled();
  expect(app.scrollTo).not.toHaveBeenCalled();
});

it("does not ask the page again after the background stops", async () => {
  const app = await setup(async () => "running");
  const opening = Promise.allSettled([app.open()]);
  await app.waitForReads(2);

  await app.pageInteractions.cleanup();
  const reads = app.getNotesLoadState.mock.calls.length;
  await vi.advanceTimersByTimeAsync(4_000);

  await expect(opening).resolves.toMatchObject([{ status: "rejected" }]);
  expect(app.getNotesLoadState).toHaveBeenCalledTimes(reads);
});
