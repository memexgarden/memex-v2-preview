import { describe, expect, it, vi } from "vitest";
import {
  EMPTY_TEXT,
  FOCUSING_ILLUSION,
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
/** The Notebook page gives no dates. */
const FOCUSING_WITHOUT_DATE = { ...FOCUSING_ILLUSION, createdAt: undefined };
const ORPHAN_BOOK = {
  title: "A late arrival",
  asin: ORPHAN.bookAsin,
  marketplaceDomain: "amazon.com",
  sourceLabels: ["notebook_dom"],
};

async function setup(lastSyncAt: string | null = LAST_SYNC) {
  const harness = createKindleImportBackgroundLogic({
    storedSettings: userSettingsWithKindle({ enabled: true, lastSyncAt }),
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
    savedHighlightTexts: () =>
      harness.savedBatches
        .flat()
        .filter(({ data }) => data.type === "annotation")
        .map(
          (item) =>
            (item.unsavedReferences as Array<{ entity: { quote: string } }>)[0]
              .entity.quote,
        ),
  };
}

describe("KindleImportBackgroundLogic highlights without a book", () => {
  it.each([LAST_SYNC, null])(
    "saves the matches and keeps the last sync time %s",
    async (lastSyncAt) => {
      const app = await setup(lastSyncAt);

      const settings = await app.syncNow([FOCUSING_WITHOUT_DATE, ORPHAN]);

      expect(app.savedHighlightTexts()).toEqual([FOCUSING_ILLUSION.text]);
      expect(settings).toMatchObject({
        status: "success",
        lastSyncAt,
        errorMessage: ONE_UNMATCHED,
      });
      expect(app.getStoredSettings()?.kindleImport.config).toEqual(settings);
    },
  );

  it("saves the highlight when its book arrives, and only then moves the sync time", async () => {
    const app = await setup();
    await app.syncNow([FOCUSING_WITHOUT_DATE, ORPHAN]);

    const settings = await app.syncByAlarm(
      [FOCUSING_WITHOUT_DATE, ORPHAN],
      [...NOTEBOOK_BOOKS, ORPHAN_BOOK],
    );

    expect(
      app.browser.calls.filter((call) => call.startsWith("notebook-dom")),
    ).toEqual([
      `notebook-dom 78 amazon.com ${LAST_SYNC}`,
      `notebook-dom 78 amazon.com ${LAST_SYNC}`,
    ]);
    // The first highlight is not sent again, so a changed note stays.
    expect(app.savedHighlightTexts()).toEqual([
      FOCUSING_ILLUSION.text,
      ORPHAN.text,
    ]);
    expect(settings?.lastSyncAt).not.toBe(LAST_SYNC);
    expect(settings?.errorMessage).toBeNull();
  });

  it("sends a saved highlight again when it changed on Amazon or the user asks for a full sync", async () => {
    const app = await setup();
    await app.syncNow([FOCUSING_WITHOUT_DATE, ORPHAN]);
    await app.syncNow([
      { ...FOCUSING_WITHOUT_DATE, note: "A new note" },
      ORPHAN,
    ]);
    expect(app.savedHighlightTexts()).toHaveLength(2);

    app.browser.notebookResponses.push(
      notebookDomResponse({
        books: NOTEBOOK_BOOKS,
        annotations: [FOCUSING_WITHOUT_DATE, ORPHAN],
      }),
    );
    await app.logic.manualSync({ mode: "full" });
    expect(app.savedHighlightTexts()).toHaveLength(3);
  });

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
    await app.logic.manualSync();
    popup.resolve({ windowId: 77, tabId: 78 });

    expect((await automatic)?.errorMessage).toBe(ONE_UNMATCHED);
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
