import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import {
  FOCUSING_ILLUSION,
  LIBRARY_ROUTES,
  NOTEBOOK_BOOKS,
  NOTEBOOK_HTML,
  NOTEBOOK_URL,
  ORPHAN,
  createKindleImportBackgroundLogic,
  kindleSettings,
  userSettingsWithKindle,
} from "./test-kindle-import-background-logic";

async function directSync(
  options: Parameters<typeof createKindleImportBackgroundLogic>[0] = {},
) {
  const { storage, first } = await setupSharedReadApp();
  return createKindleImportBackgroundLogic({
    aiChat: storage.aiChat,
    userId: first.user.id,
    storedSettings: userSettingsWithKindle({ enabled: true }),
    canUsePopupDomSync: false,
    fetchRoutes: {
      ...LIBRARY_ROUTES,
      [NOTEBOOK_URL]: { body: NOTEBOOK_HTML },
    },
    ...options,
  });
}

function titles(batch: Array<{ data: Record<string, unknown> }>) {
  return batch.map(({ data }) => data.title);
}

describe("KindleImportBackgroundLogic direct sync", () => {
  it("without popup support, saves the books of the library, the Notebook page and the digital library", async () => {
    const harness = await directSync();
    await harness.logic.initialize();

    await harness.logic.manualSync();

    expect(harness.http.requests).toEqual([
      "https://read.amazon.com/kindle-library/search?query=&libraryType=BOOKS&sortType=recency&querySize=50",
      "https://read.amazon.com/kindle-library/search?query=&libraryType=BOOKS&sortType=recency&querySize=50&paginationToken=page-2",
      NOTEBOOK_URL,
      "https://www.amazon.com/hz/mycd/digital-console/contentlist/booksAll/dateDsc/",
      "https://www.amazon.com/gp/digital/fiona/manage",
      "https://www.amazon.com/gp/digital/your-account/order-summary.html",
      "https://read.amazon.com/kindle-library/search?query=&libraryType=BOOKS",
    ]);
    expect(harness.browser.calls).toEqual([]);
    expect(harness.savedBatches).toHaveLength(1);
    expect(titles(harness.savedBatches[0])).toEqual([
      "Thinking, Fast and Slow",
      "Project Hail Mary",
      "Atomic Habits",
      "Sapiens: A Brief History of Humankind",
    ]);
    expect(harness.savedBatches[0][0].data.kindle).toEqual({
      marketplace_domain: "amazon.com",
      asin: "B00555X8OA",
      reader_url: "https://read.amazon.com/?asin=B00555X8OA",
      cover_url: "https://m.media-amazon.com/images/I/41shZGS-G+L.jpg",
      reading_progress: "42",
      sources: ["purchase_history", "direct", "notebook"],
    });
    expect(harness.logic.state.settings?.status).toBe("success");
  });

  it("a signed-out Notebook page fails the direct sync with a new sign-in request", async () => {
    const harness = await directSync({
      fetchRoutes: {
        ...LIBRARY_ROUTES,
        [NOTEBOOK_URL]: {
          body: "<title>Amazon Sign-In</title><p>Sign in to your Kindle account</p>",
        },
      },
    });
    await harness.logic.initialize();

    await expect(harness.logic.manualSync()).rejects.toThrow(
      "Kindle session needs reauthentication",
    );
    expect(harness.logic.state.needsReauth).toBe(true);
    expect(harness.savedBatches).toEqual([]);
  });

  it("manualSyncFromNotebookDom saves the library books with the highlights that the page sent", async () => {
    const harness = await directSync();
    await harness.logic.initialize();

    const result = await harness.logic.manualSyncFromNotebookDom({
      marketplaceDomain: "amazon.com",
      payload: {
        books: NOTEBOOK_BOOKS,
        annotations: [FOCUSING_ILLUSION, ORPHAN],
        diagnostics: { annotationNodes: 2 },
      },
    });

    expect(result.settings?.status).toBe("success");
    expect(titles(harness.savedBatches[0])).toEqual([
      "Thinking, Fast and Slow",
      "Project Hail Mary",
      "Atomic Habits",
      "Sapiens: A Brief History of Humankind",
    ]);
    expect(
      (harness.savedBatches[0][0].data.kindle as { sources: string[] }).sources,
    ).toEqual(["purchase_history", "direct", "notebook", "notebook_dom"]);
    expect(
      harness.savedBatches[1].map(
        (item) => (item.data as { external_id: string }).external_id,
      ),
    ).toEqual(["kindle-annotation:B00555X8OA:QID:1"]);
  });

  it("manualSyncFromNotebookDom warns about a payload without highlights", async () => {
    const harness = await directSync();
    await harness.logic.initialize();

    await harness.logic.manualSyncFromNotebookDom({
      payload: { books: NOTEBOOK_BOOKS, annotations: [] },
    });

    expect(harness.warn).toHaveBeenCalledWith(
      "Kindle Notebook DOM scrape returned no annotations",
      { bookCount: 2 },
    );
    expect(harness.savedBatches).toHaveLength(1);
  });

  it("manualSyncFromNotebookDom fails when the Notebook page is signed out", async () => {
    const harness = await directSync({
      fetchRoutes: {
        ...LIBRARY_ROUTES,
        [NOTEBOOK_URL]: { body: "<p>Sign in with your Amazon account</p>" },
      },
    });
    await harness.logic.initialize();

    await expect(
      harness.logic.manualSyncFromNotebookDom({
        payload: { books: [], annotations: [FOCUSING_ILLUSION] },
      }),
    ).rejects.toThrow("Kindle session needs reauthentication");
    expect(harness.logic.state.needsReauth).toBe(true);
  });
});

describe("KindleImportBackgroundLogic highlight matching", () => {
  const MEDITATIONS_TITLE = "Meditations: A New Translation";

  function savedHighlightBookIds(
    batch: Array<Record<string, unknown>> | undefined,
  ) {
    return (batch ?? []).map(
      (item) => (item.relatedContentIds as string[] | undefined)?.[0],
    );
  }

  it("does not match a highlight by title when two books have that title", async () => {
    const harness = await directSync();
    await harness.logic.initialize();

    await harness.logic.manualSyncFromNotebookDom({
      payload: {
        books: [
          {
            title: "Meditations",
            asin: "B000MED001",
            marketplaceDomain: "amazon.com",
            sourceLabels: ["notebook_dom"],
          },
          {
            title: "Meditations",
            asin: "B000MED002",
            marketplaceDomain: "amazon.com",
            sourceLabels: ["notebook_dom"],
          },
        ],
        annotations: [
          {
            bookTitle: "Meditations",
            marketplaceDomain: "amazon.com",
            text: "You have power over your mind, not outside events.",
          },
        ],
      },
    });

    expect(harness.savedBatches).toHaveLength(1);
    expect(harness.warn).toHaveBeenCalledWith(
      "Kindle import skipped annotations with no saved matching book",
      { skippedAnnotations: 1, totalAnnotations: 1 },
    );
  });

  it("matches a highlight by the title that the book had before the enrichment", async () => {
    const harness = await directSync({
      enrichedBooks: [
        {
          clientBookKey: "meditations",
          title: "Meditations:  A New Translation",
          authors: ["Marcus Aurelius"],
          publisher: "Modern Library",
        },
      ],
    });
    await harness.logic.initialize();

    await harness.logic.manualSyncFromNotebookDom({
      payload: {
        books: [
          {
            title: MEDITATIONS_TITLE,
            asin: "B000MED003",
            authors: ["Marcus Aurelius"],
            marketplaceDomain: "amazon.com",
            sourceLabels: ["notebook_dom"],
          },
        ],
        annotations: [
          {
            bookTitle: MEDITATIONS_TITLE,
            marketplaceDomain: "amazon.com",
            highlightId: "QID:9",
            text: "The impediment to action advances action.",
          },
        ],
      },
    });

    const meditationsIndex = harness.savedBatches[0].findIndex(
      ({ data }) => data.title === "Meditations:  A New Translation",
    );
    expect(meditationsIndex).toBeGreaterThanOrEqual(0);
    expect(savedHighlightBookIds(harness.savedBatches[1])).toEqual([
      `saved-${meditationsIndex + 1}`,
    ]);
  });

  it("fails the sync when the save of the highlights fails", async () => {
    const harness = await directSync({
      saveFailures: [[], ["Kindle session is not authorized"]],
    });
    await harness.logic.initialize();

    await expect(
      harness.logic.manualSyncFromNotebookDom({
        payload: { books: NOTEBOOK_BOOKS, annotations: [FOCUSING_ILLUSION] },
      }),
    ).rejects.toThrow("Kindle session is not authorized");
    expect(harness.savedBatches).toHaveLength(2);
    expect(harness.logic.state.settings?.status).toBe("error");
    expect(harness.logic.state.needsReauth).toBe(true);
  });
});

describe("KindleImportBackgroundLogic save attempts", () => {
  it("retries a failed save and then completes the sync", async () => {
    const harness = await directSync({ saveFailures: [["Database is busy"]] });
    await harness.logic.initialize();

    await harness.logic.manualSync();

    expect(harness.savedBatches).toHaveLength(2);
    expect(harness.warn).toHaveBeenCalledWith(
      "Kindle import save attempt failed; retrying",
      { attempt: 1, maxAttempts: 4, error: new Error("Database is busy") },
    );
    expect(harness.logic.state.settings?.status).toBe("success");
  });

  it("stops after four failed saves and records the error", async () => {
    const failure = ["Database is busy", "", "", "Database is busy"];
    const harness = await directSync({
      saveFailures: [failure, failure, failure, failure],
    });
    await harness.logic.initialize();

    await expect(harness.logic.manualSync()).rejects.toThrow(
      "Database is busy\nDatabase is busy",
    );

    expect(harness.savedBatches).toHaveLength(4);
    expect(harness.logic.state).toEqual({
      isSyncing: false,
      settings: kindleSettings({
        enabled: true,
        status: "error",
        errorMessage: "Database is busy\nDatabase is busy",
      }),
      needsReauth: false,
      lastError: "Database is busy\nDatabase is busy",
    });
    expect(harness.captureError).toHaveBeenCalledTimes(1);
  });

  it("does not retry a save that failed for a lost Kindle session", async () => {
    const harness = await directSync({
      saveFailures: [["Kindle session is not authorized"]],
    });
    await harness.logic.initialize();

    await expect(harness.logic.manualSync()).rejects.toThrow(
      "Kindle session is not authorized",
    );
    expect(harness.savedBatches).toHaveLength(1);
    expect(harness.logic.state.needsReauth).toBe(true);
  });

  it("reports a failure to save the error status separately", async () => {
    const harness = await directSync({ fetchRoutes: {} });
    harness.updateUserSettings.mockReturnValueOnce(Effect.succeed(true));
    harness.updateUserSettings.mockReturnValueOnce(
      Effect.fail(new Error("Settings write failed")),
    );
    await harness.logic.initialize();

    await expect(harness.logic.manualSync()).rejects.toThrow(
      "Kindle request failed (404)",
    );

    expect(harness.captureError.mock.calls).toEqual([
      [
        new Error("Kindle request failed (404)"),
        { context: "kindle-import:sync", errorClass: "yellow" },
      ],
      [
        new Error("Settings write failed"),
        { context: "kindle-import:save-sync-error", errorClass: "yellow" },
      ],
    ]);
    expect(harness.logic.state).toMatchObject({
      isSyncing: false,
      lastError: "Kindle request failed (404)",
    });
  });

  it("does not save an error status when the sync fails before it starts", async () => {
    const harness = await directSync({ userId: null });
    await harness.logic.initialize();

    await expect(harness.logic.manualSync()).rejects.toThrow("No current user");

    expect(harness.updateUserSettings).not.toHaveBeenCalled();
    expect(harness.captureError).toHaveBeenCalledTimes(1);
    expect(harness.logic.state).toEqual({
      isSyncing: false,
      settings: null,
      needsReauth: false,
      lastError: "No current user",
    });
  });
});
