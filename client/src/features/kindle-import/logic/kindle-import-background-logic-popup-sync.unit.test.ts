import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import {
  FOCUSING_ILLUSION,
  LIBRARY_ROUTES,
  NOTEBOOK_URL,
  REPETITION,
  THINKING_METADATA,
  createKindleImportBackgroundLogic,
  kindleSettings,
  notebookDomResponse,
  notebookPayload,
  userSettingsWithKindle,
} from "./test-kindle-import-background-logic";

const NOW = "2026-12-22T08:00:00.000Z";

async function popupSync(
  options: Parameters<typeof createKindleImportBackgroundLogic>[0] = {},
) {
  const { storage, first } = await setupSharedReadApp();
  const harness = createKindleImportBackgroundLogic({
    aiChat: storage.aiChat,
    userId: first.user.id,
    storedSettings: userSettingsWithKindle({ enabled: true }),
    fetchRoutes: { ...LIBRARY_ROUTES },
    enrichedBooks: [THINKING_METADATA],
    ...options,
  });
  harness.browser.notebookResponses.push(notebookPayload());
  return harness;
}

function savedBookSummaries(batch: Array<{ data: Record<string, unknown> }>) {
  return batch.map(({ data }) => ({
    type: data.type,
    title: data.title,
    external_id: data.external_id,
    source_identity: data.source_identity,
    sources: (data.kindle as { sources?: string[] }).sources,
  }));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("KindleImportBackgroundLogic popup sync", () => {
  it("imports the library books and the Notebook highlights of a first full sync", async () => {
    const harness = await popupSync();
    await harness.logic.initialize();

    const result = await harness.logic.manualSync();

    const success = kindleSettings({
      enabled: true,
      // One highlight has no book, so the next sync reads all of them again.
      lastSyncAt: null,
      status: "success",
      errorMessage:
        "1 Kindle highlight has no matching book and was not saved. The next sync tries it again.",
    });
    expect(result).toEqual({
      isSyncing: false,
      settings: success,
      needsReauth: false,
      lastError: null,
    });
    expect(harness.getStoredSettings()?.kindleImport.config).toEqual(success);
    expect(harness.browser.calls).toEqual([
      "popup https://read.amazon.com/kindle-library",
      "wait 78",
      `navigate 78 ${NOTEBOOK_URL}`,
      "notebook-dom 78 amazon.com -",
      "close 77",
    ]);
    expect(harness.savedBatches).toHaveLength(2);
    expect(savedBookSummaries(harness.savedBatches[0])).toEqual([
      {
        type: "book",
        title: "Thinking, Fast and Slow",
        external_id: undefined,
        source_identity: "isbn",
        sources: ["purchase_history", "direct", "notebook_dom"],
      },
      {
        type: "audiobook",
        title: "Project Hail Mary",
        external_id: "audiobook:amazon.com:B08G9PRS1K",
        source_identity: "kindle",
        sources: ["purchase_history", "direct"],
      },
      {
        type: "book",
        title: "Atomic Habits",
        external_id: undefined,
        source_identity: "kindle",
        sources: ["library", "direct"],
      },
      {
        type: "book",
        title: "Sapiens: A Brief History of Humankind",
        external_id: undefined,
        source_identity: "kindle",
        sources: ["library"],
      },
    ]);
    expect(harness.savedBatches[0][0]).toEqual({
      data: {
        type: "book",
        title: "Thinking, Fast and Slow",
        authors: ["Daniel Kahneman"],
        cover_url: "https://m.media-amazon.com/images/I/41shZGS-G+L.jpg",
        isbn_10: ["0374533555"],
        isbn_13: ["9780374533557"],
        publisher: "Farrar, Straus and Giroux",
        published_at: Date.parse("2011-10-25T00:00:00.000Z"),
        page_count: 499,
        language: "en",
        source_identity: "isbn",
        kindle: {
          marketplace_domain: "amazon.com",
          asin: "B00555X8OA",
          notebook_url: "https://read.amazon.com/notebook?asin=B00555X8OA",
          reader_url: "https://read.amazon.com/?asin=B00555X8OA",
          cover_url: "https://m.media-amazon.com/images/I/41shZGS-G+L.jpg",
          reading_progress: "42",
          sources: ["purchase_history", "direct", "notebook_dom"],
        },
      },
      waitForEnrichment: true,
      waitForIndexing: false,
    });
    expect(harness.savedBatches[0][1]).toEqual({
      data: {
        type: "audiobook",
        external_id: "audiobook:amazon.com:B08G9PRS1K",
        title: "Project Hail Mary",
        authors: ["Weir, Andy:"],
        narrators: ["Ray Porter"],
        source_identity: "kindle",
        kindle: {
          marketplace_domain: "amazon.com",
          asin: "B08G9PRS1K",
          sources: ["purchase_history", "direct"],
        },
      },
      waitForEnrichment: false,
      waitForIndexing: false,
    });
    const [first, second] = harness.savedBatches[1];
    const selectorId = (first.relatedContentIds as string[])[1];
    expect(selectorId).toBeTypeOf("string");
    expect((second.relatedContentIds as string[])[1]).not.toBe(selectorId);
    expect(harness.savedBatches[1]).toEqual([
      {
        data: {
          id: expect.any(String),
          type: "annotation",
          external_id: "kindle-annotation:9780374533557:QID:1",
          text: "Focusing illusion",
          content: {
            type: "doc",
            content: [
              { type: "memex-reference", attrs: { contentId: selectorId } },
              {
                type: "paragraph",
                content: [{ type: "text", text: "Focusing illusion" }],
              },
            ],
          },
          private: false,
        },
        relatedContentIds: ["saved-1", selectorId],
        unsavedReferences: [
          {
            clientReferenceId: selectorId,
            entity: {
              id: selectorId,
              type: "selector",
              external_id: "kindle-selector:9780374533557:QID:1",
              selector_type: "text_selector",
              target_id: "saved-1",
              quote: FOCUSING_ILLUSION.text,
              color: 1,
              position: {
                kindle_location: "6,452",
                kindle_color: "yellow",
                kindle_highlight_id: "QID:1",
              },
            },
          },
        ],
        waitForEnrichment: false,
        waitForIndexing: false,
      },
      expect.objectContaining({
        relatedContentIds: ["saved-1", expect.any(String)],
        unsavedReferences: [
          expect.objectContaining({
            entity: expect.objectContaining({
              quote: REPETITION.text,
              color: 3,
              page_number: 62,
            }),
          }),
        ],
      }),
    ]);
    expect(harness.enrichRequests).toEqual([
      {
        enrich: true,
        books: [
          expect.objectContaining({ title: "Thinking, Fast and Slow" }),
          expect.objectContaining({ title: "Atomic Habits" }),
        ],
      },
    ]);
    expect(harness.warn.mock.calls.map(([message]) => message)).toEqual([
      "Kindle Notebook DOM scrape extracted payload",
      "Kindle import direct request failed",
      "Kindle import direct request failed",
      "Kindle import skipped annotations with no saved matching book",
    ]);
    expect(harness.warn).toHaveBeenLastCalledWith(
      "Kindle import skipped annotations with no saved matching book",
      { skippedAnnotations: 1, totalAnnotations: 4 },
    );
    expect(
      harness.events.map(({ state }) => [
        state.isSyncing,
        state.settings?.status,
        state.lastError,
      ]),
    ).toEqual([
      [true, undefined, null],
      [true, "running", null],
      [true, "success", null],
      [false, "success", null],
    ]);
  });

  it("a delta sync asks the Notebook for changes since the last sync and saves only newer highlights", async () => {
    const harness = await popupSync({
      storedSettings: userSettingsWithKindle({
        enabled: true,
        lastSyncAt: "2026-11-15T00:00:00.000Z",
      }),
    });
    await harness.logic.initialize();

    await harness.logic.manualSync({ marketplaceDomain: "amazon.com" });

    expect(harness.browser.calls).toContain(
      "notebook-dom 78 amazon.com 2026-11-15T00:00:00.000Z",
    );
    expect(
      harness.savedBatches[1].map(
        (item) => (item.data as { external_id: string }).external_id,
      ),
    ).toEqual(["kindle-annotation:9780374533557:QID:2"]);
    expect(harness.warn).toHaveBeenCalledWith(
      "Kindle import skipped annotations with no saved matching book",
      { skippedAnnotations: 1, totalAnnotations: 3 },
    );
  });

  it("a full sync mode ignores the last sync time", async () => {
    const harness = await popupSync({
      storedSettings: userSettingsWithKindle({
        enabled: true,
        lastSyncAt: "2026-11-15T00:00:00.000Z",
      }),
    });
    await harness.logic.initialize();

    await harness.logic.manualSync({ mode: "full" });

    expect(harness.browser.calls).toContain("notebook-dom 78 amazon.com -");
    expect(harness.savedBatches[1]).toHaveLength(2);
  });

  it("retries the Notebook request until the content script answers", async () => {
    const harness = await popupSync();
    harness.browser.notebookResponses.unshift({
      type: "MEMEX_KINDLE_IMPORT_NOTEBOOK_DOM_RESPONSE",
      status: "error",
      message: "Notebook is still loading",
    });
    await harness.logic.initialize();

    await harness.logic.manualSync();

    expect(
      harness.browser.calls.filter((call) => call.startsWith("notebook-dom")),
    ).toHaveLength(2);
    expect(harness.savedBatches).toHaveLength(2);
  });

  it("a signed-out Notebook stops the sync and asks for a new sign-in", async () => {
    const harness = await popupSync();
    harness.browser.notebookResponses.splice(
      0,
      1,
      notebookDomResponse({ loggedOut: true }),
    );
    await harness.logic.initialize();

    await expect(harness.logic.manualSync()).rejects.toThrow(
      "Kindle session needs reauthentication",
    );

    expect(harness.logic.state).toEqual({
      isSyncing: false,
      settings: kindleSettings({
        enabled: true,
        status: "error",
        errorMessage: "Kindle session needs reauthentication",
      }),
      needsReauth: true,
      lastError: "Kindle session needs reauthentication",
    });
    expect(harness.captureError).toHaveBeenCalledWith(
      new Error("Kindle session needs reauthentication"),
      { context: "kindle-import:sync", errorClass: "yellow" },
    );
    expect(harness.savedBatches).toEqual([]);
    expect(harness.browser.calls.at(-1)).toBe("close 77");
  });

  it("warns when the Notebook has no highlights", async () => {
    const harness = await popupSync();
    harness.browser.notebookResponses.splice(
      0,
      1,
      notebookDomResponse({ books: [] }),
    );
    await harness.logic.initialize();

    await harness.logic.manualSync();

    expect(harness.warn).toHaveBeenCalledWith(
      "Kindle Notebook DOM scrape returned no annotations",
      { bookCount: 0 },
    );
    expect(harness.savedBatches).toHaveLength(1);
  });

  it("a failed library request opens the Notebook in the popup, closes it and fails the sync", async () => {
    const harness = await popupSync({ fetchRoutes: {} });
    await harness.logic.initialize();

    await expect(harness.logic.manualSync()).rejects.toThrow(
      "Kindle request failed (404)",
    );

    expect(harness.browser.calls).toEqual([
      "popup https://read.amazon.com/kindle-library",
      "wait 78",
      `navigate 78 ${NOTEBOOK_URL}`,
      "close 77",
    ]);
    expect(harness.logic.state.needsReauth).toBe(false);
  });

  it("a second sync request during a running sync gets the result of that sync", async () => {
    const harness = await popupSync();
    await harness.logic.initialize();

    const first = harness.logic.manualSync();
    const second = harness.logic.manualSync();

    expect(await second).toEqual(await first);
    expect((await second).isSyncing).toBe(false);
    expect(harness.browser.service.createSyncPopup).toHaveBeenCalledTimes(1);
  });
});
