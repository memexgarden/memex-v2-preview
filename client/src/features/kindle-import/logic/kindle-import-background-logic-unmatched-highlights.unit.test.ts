import { describe, expect, it, vi } from "vitest";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import {
  EMPTY_TEXT,
  LIBRARY_ROUTES,
  NOTEBOOK_BOOKS,
  NOTEBOOK_URL,
  ORPHAN,
  REPETITION,
  THINKING_METADATA,
  createKindleImportBackgroundLogic,
  notebookDomResponse,
  userSettingsWithKindle,
} from "./test-kindle-import-background-logic";

const ALARM_NAME = "memex-kindle-import-sync";
const LAST_SYNC = "2026-10-15T00:00:00.000Z";
const ONE_UNMATCHED =
  "1 Kindle highlight has no matching book and was not saved. The next sync tries it again.";
const SECOND_ORPHAN = { ...ORPHAN, text: "Another highlight without a book" };

async function setup() {
  const { storage, first } = await setupSharedReadApp();
  const harness = createKindleImportBackgroundLogic({
    aiChat: storage.aiChat,
    userId: first.user.id,
    storedSettings: userSettingsWithKindle({
      enabled: true,
      lastSyncAt: LAST_SYNC,
    }),
    fetchRoutes: { ...LIBRARY_ROUTES },
    enrichedBooks: [THINKING_METADATA],
  });
  await harness.logic.initialize();
  const answer = (annotations: unknown[], books: unknown[] = NOTEBOOK_BOOKS) =>
    harness.browser.notebookResponses.push(
      notebookDomResponse({ books, annotations }),
    );
  return {
    ...harness,
    async syncNow(...notebook: Parameters<typeof answer>) {
      answer(...notebook);
      return (await harness.logic.manualSync()).settings;
    },
    async syncByAlarm(...notebook: Parameters<typeof answer>) {
      const before = harness.events.length;
      answer(...notebook);
      harness.browser.fireAlarm(ALARM_NAME);
      await vi.waitFor(() => {
        expect(harness.events.length).toBeGreaterThan(before + 2);
        expect(harness.logic.state.isSyncing).toBe(false);
      });
      return harness.logic.state.settings;
    },
  };
}

describe("KindleImportBackgroundLogic highlights without a book", () => {
  it("an automatic sync shows the message only for another set of highlights", async () => {
    const app = await setup();

    expect((await app.syncByAlarm([ORPHAN]))?.errorMessage).toBe(ONE_UNMATCHED);
    expect((await app.syncByAlarm([ORPHAN]))?.errorMessage).toBeNull();
    expect((await app.syncByAlarm([SECOND_ORPHAN, ORPHAN]))?.errorMessage).toBe(
      "2 Kindle highlights have no matching book and were not saved. The next sync tries them again.",
    );
    expect(
      (await app.syncByAlarm([ORPHAN, SECOND_ORPHAN]))?.errorMessage,
    ).toBeNull();
    expect((await app.syncByAlarm([SECOND_ORPHAN]))?.errorMessage).toBe(
      ONE_UNMATCHED,
    );
  });

  it("a sync of the user always shows the message, also when it joins an automatic one", async () => {
    const app = await setup();
    await app.syncNow([ORPHAN]);
    expect((await app.syncNow([ORPHAN]))?.errorMessage).toBe(ONE_UNMATCHED);

    const opened = Promise.withResolvers<void>();
    const popup = Promise.withResolvers<{ windowId: number; tabId: number }>();
    app.browser.service.createSyncPopup.mockImplementationOnce(() => {
      opened.resolve();
      return popup.promise;
    });
    const automatic = app.syncByAlarm([ORPHAN]);
    await opened.promise;
    const joined = app.logic.manualSync();
    popup.resolve({ windowId: 77, tabId: 78 });

    // The user gets the result of the running sync, not its state before that.
    expect(await joined).toMatchObject({
      isSyncing: false,
      settings: { status: "success", errorMessage: ONE_UNMATCHED },
    });
    expect((await automatic)?.errorMessage).toBe(ONE_UNMATCHED);
  });

  it("gives the message to a user who joins while the automatic sync stores its result", async () => {
    const app = await setup();
    await app.syncNow([ORPHAN]);
    let joined: ReturnType<typeof app.logic.manualSync> | undefined;
    let isRunning = false;
    app.logic.events.listen(({ state }) => {
      isRunning ||= state.settings?.status === "running";
      if (isRunning && state.settings?.status === "success") {
        joined ??= app.logic.manualSync();
      }
    });

    await app.syncByAlarm([ORPHAN]);

    expect((await joined)?.settings?.errorMessage).toBe(ONE_UNMATCHED);
  });

  it("moves the sync time when only a highlight without a text has no book", async () => {
    const app = await setup();

    const settings = await app.syncNow([
      REPETITION,
      { ...EMPTY_TEXT, bookAsin: ORPHAN.bookAsin },
    ]);

    expect(settings?.lastSyncAt).not.toBe(LAST_SYNC);
    expect(settings?.errorMessage).toBeNull();
  });

  it("gives the message to a Memex page that asked for the sync", async () => {
    const app = await setup();
    app.browser.notebookResponses.push(
      notebookDomResponse({ books: NOTEBOOK_BOOKS, annotations: [ORPHAN] }),
    );

    const { responses } = app.browser.sendMessage(
      { type: "FORCE_KINDLE_IMPORT_SYNC" },
      { url: "https://memex.garden/dashboard" },
    );

    await vi.waitFor(() =>
      expect(responses).toEqual([
        { status: "success", message: ONE_UNMATCHED },
      ]),
    );
    expect(app.browser.calls).toContain(`navigate 78 ${NOTEBOOK_URL}`);
  });
});
