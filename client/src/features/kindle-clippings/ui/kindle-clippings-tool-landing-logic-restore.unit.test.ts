import { describe, expect, it } from "vitest";
import { parseKindleClippingsText } from "@/features/kindle-clippings/utils/kindle-clippings";
import type { StoredKindleClippingsImportState } from "../storage/types";
import { createKindleClippingBookEnricher } from "./kindle-clippings-tool-landing-logic";
import {
  ATOMIC_KEY,
  CLIPPINGS_TEXT,
  END_OF_NOW_DAY,
  NOW_MS,
  THINKING_KEY,
  UI_CAPABILITIES,
  createLandingLogic,
  createPersistence,
  deferred,
  enrichedMetadata,
  settled,
} from "./test-kindle-clippings-tool-landing-logic";

const LAST_PARSE_AT = new Date(2026, 0, 12, 18, 0, 0).getTime();

function storedImportState(
  overrides: Partial<StoredKindleClippingsImportState> = {},
): StoredKindleClippingsImportState {
  const parsed = parseKindleClippingsText(CLIPPINGS_TEXT);
  return {
    id: "last-import",
    savedAt: LAST_PARSE_AT,
    sourceText: CLIPPINGS_TEXT,
    filename: "My Clippings.txt",
    format: "csv",
    shouldEnrich: true,
    dateFilterFromPreset: "beginning",
    dateFilterToPreset: "today",
    dateFilterToTimestamp: END_OF_NOW_DAY,
    lastSuccessfulParseAt: LAST_PARSE_AT,
    parsed,
    bookMetadata: enrichedMetadata(parsed),
    bookMetadataEnrichmentStatus: "complete",
    selectedBookKey: ATOMIC_KEY,
    query: "systems",
    notice: null,
    ...overrides,
  };
}

describe("KindleClippingsToolLandingLogic start and restore", () => {
  it("starts empty without persistence", async () => {
    const { logic } = createLandingLogic();

    expect(logic.state).toMatchObject({
      status: "pristine",
      sourceText: "",
      format: "json",
      shouldEnrich: true,
      dateFilterFromPreset: "beginning",
      dateFilterFromPresetOptions: [
        { id: "beginning", label: "Since beginning" },
        { id: "custom", label: "Custom" },
      ],
      dateFilterToPreset: "today",
      dateFilterToPresetOptions: [
        { id: "today", label: "Today" },
        { id: "custom", label: "Custom" },
      ],
      dateFilterToTimestamp: END_OF_NOW_DAY,
      books: [],
      canExport: false,
      selectedBook: null,
      visibleClippingEntities: [],
    });
    expect(logic.state.resultCardContext.uiCapabilities).toBe(UI_CAPABILITIES);

    await logic.initialize();

    expect(logic.state.status).toBe("pristine");
    expect(logic.state.loadTimestampState).toBe("success");
    expect(logic.state.restoreState).toBe("success");
  });

  it("restores the last import with its book view and the last parse time", async () => {
    const { persistence } = createPersistence({
      lastSuccessfulParseAt: LAST_PARSE_AT,
      lastImportState: storedImportState(),
    });
    const { logic, enrichBooks } = createLandingLogic({ persistence });
    expect(logic.state.status).toBe("restoring");

    await logic.initialize();

    expect(enrichBooks).not.toHaveBeenCalled();
    expect(logic.state).toMatchObject({
      status: "success",
      sourceText: CLIPPINGS_TEXT,
      filename: "My Clippings.txt",
      format: "csv",
      query: "systems",
      selectedBookKey: ATOMIC_KEY,
      lastSuccessfulParseAt: LAST_PARSE_AT,
      bookMetadataEnrichmentStatus: "complete",
      canExport: true,
    });
    expect(logic.state.dateFilterFromPresetOptions.map(({ id }) => id)).toEqual(
      ["beginning", "last-success", "custom"],
    );
    expect(logic.state.books.map((book) => book.clientBookKey)).toEqual([
      THINKING_KEY,
      ATOMIC_KEY,
    ]);
    expect(logic.state.books[0].publisher).toBe("Farrar, Straus and Giroux");
    expect(logic.state.visibleBooks.map((book) => book.title)).toEqual([
      "Atomic Habits",
    ]);
    expect(
      logic.state.visibleClippingEntities.map(({ entity }) => entity.text),
    ).toEqual([
      "You do not rise to the level of your goals. You fall to the level of your systems.",
    ]);
  });

  it("refreshes restored books without metadata and saves the enriched import", async () => {
    const stored = storedImportState({
      bookMetadata: parseKindleClippingsText(CLIPPINGS_TEXT).books,
      bookMetadataEnrichmentStatus: "not-requested",
      query: "",
      selectedBookKey: null,
    });
    const { persistence, saved } = createPersistence({
      lastImportState: stored,
    });
    const { logic, enrichBooks } = createLandingLogic({ persistence });

    await logic.initialize();
    await settled();

    expect(enrichBooks).toHaveBeenCalledWith(stored.parsed);
    expect(logic.state).toMatchObject({
      status: "success",
      enrichRestoredState: "success",
      bookMetadataEnrichmentStatus: "complete",
      selectedBookKey: THINKING_KEY,
    });
    expect(logic.state.books[0].isbn_13).toEqual(["9780374533557"]);
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      savedAt: NOW_MS,
      bookMetadataEnrichmentStatus: "complete",
      selectedBookKey: THINKING_KEY,
    });
    expect(saved[0].bookMetadata[0]).toMatchObject({
      publisher: "Farrar, Straus and Giroux",
    });
  });

  it("keeps the restored import when the refresh of its books fails", async () => {
    const stored = storedImportState({
      bookMetadata: parseKindleClippingsText(CLIPPINGS_TEXT).books,
      bookMetadataEnrichmentStatus: undefined,
    });
    const { persistence, saved } = createPersistence({
      lastImportState: stored,
    });
    const { logic, enrichBooks, warn } = createLandingLogic({ persistence });
    enrichBooks.mockRejectedValueOnce(new Error("Google Books quota"));

    await logic.initialize();

    expect(logic.state).toMatchObject({
      status: "success",
      enrichRestoredState: "error",
      enrichRestoredError: "Google Books quota",
      bookMetadataEnrichmentStatus: "not-requested",
    });
    expect(warn).toHaveBeenCalledWith(
      "Failed to refresh restored Kindle clipping book metadata",
      { error: new Error("Google Books quota") },
    );
    expect(saved).toEqual([]);
  });

  it("does not refresh a restored import that did not ask for enrichment", async () => {
    const { persistence } = createPersistence({
      lastImportState: storedImportState({
        shouldEnrich: false,
        bookMetadata: parseKindleClippingsText(CLIPPINGS_TEXT).books,
        bookMetadataEnrichmentStatus: "not-requested",
      }),
    });
    const { logic, enrichBooks } = createLandingLogic({ persistence });

    await logic.initialize();

    expect(enrichBooks).not.toHaveBeenCalled();
    expect(logic.state.shouldEnrich).toBe(false);
  });

  it("does not refresh restored books that have some metadata", async () => {
    const plainBooks = parseKindleClippingsText(CLIPPINGS_TEXT).books;
    const { persistence } = createPersistence({
      lastImportState: storedImportState({
        bookMetadata: plainBooks.map((book) => ({
          ...book,
          publisher: "Penguin",
        })),
        bookMetadataEnrichmentStatus: "not-requested",
      }),
    });
    const { logic, enrichBooks } = createLandingLogic({ persistence });

    await logic.initialize();

    expect(enrichBooks).not.toHaveBeenCalled();
    expect(logic.state.status).toBe("success");
  });

  it("ignores a stored import without a parse result", async () => {
    const { persistence } = createPersistence({
      lastImportState: {
        ...storedImportState(),
        parsed: null as never,
      },
    });
    const { logic } = createLandingLogic({ persistence });

    await logic.initialize();

    expect(logic.state.status).toBe("pristine");
    expect(logic.state.sourceText).toBe("");
  });

  it("does not read the stored import when the import state is not kept", async () => {
    const { persistence } = createPersistence({
      lastImportState: storedImportState(),
    });
    const { logic } = createLandingLogic({
      persistence,
      inputs: { persistImportState: false },
    });
    expect(logic.state.status).toBe("pristine");

    await logic.initialize();

    expect(persistence.getLastImportState).not.toHaveBeenCalled();
    expect(persistence.getLastSuccessfulParseTime).toHaveBeenCalled();
  });

  it("records failed reads of the parse time and the stored import", async () => {
    const { persistence } = createPersistence();
    persistence.getLastSuccessfulParseTime.mockRejectedValueOnce(
      new Error("Storage unavailable"),
    );
    persistence.getLastImportState.mockRejectedValueOnce(
      new Error("Storage unavailable"),
    );
    const { logic, warn } = createLandingLogic({ persistence });

    await logic.initialize();

    expect(logic.state).toMatchObject({
      status: "pristine",
      loadTimestampState: "error",
      loadTimestampError: "Storage unavailable",
      restoreState: "error",
      restoreError: "Storage unavailable",
    });
    expect(warn.mock.calls).toEqual([
      [
        "Failed to load Kindle clipping parse timestamp",
        { error: new Error("Storage unavailable") },
      ],
      [
        "Failed to restore Kindle clipping import",
        { error: new Error("Storage unavailable") },
      ],
    ]);
  });

  it("stops the restore when the page closes during the read", async () => {
    const { persistence } = createPersistence();
    const read = deferred<StoredKindleClippingsImportState | null>();
    persistence.getLastImportState.mockReturnValueOnce(read.promise);
    const { logic, enrichBooks } = createLandingLogic({ persistence });

    const started = logic.initialize();
    await settled();
    const cleanup = logic.cleanup();
    read.resolve(
      storedImportState({
        bookMetadataEnrichmentStatus: "not-requested",
        bookMetadata: parseKindleClippingsText(CLIPPINGS_TEXT).books,
      }),
    );
    await started.catch(() => undefined);
    await cleanup;

    expect(logic.state.sourceText).toBe("");
    expect(enrichBooks).not.toHaveBeenCalled();
  });
});

describe("KindleClippingsToolLandingLogic reads after the page closes", () => {
  it("does not log a failed read of the parse time after the page closes", async () => {
    const { persistence } = createPersistence();
    const read = deferred<number | null>();
    persistence.getLastSuccessfulParseTime.mockReturnValueOnce(read.promise);
    const { logic, warn } = createLandingLogic({ persistence });

    const started = logic.initialize();
    await settled();
    const cleanup = logic.cleanup();
    read.reject(new Error("Storage unavailable"));
    await started.catch(() => undefined);
    await cleanup;
    await settled();

    expect(warn).not.toHaveBeenCalled();
    expect(persistence.getLastImportState).not.toHaveBeenCalled();
  });

  it("does not log a failed read of the stored import after the page closes", async () => {
    const { persistence } = createPersistence();
    const read = deferred<StoredKindleClippingsImportState | null>();
    persistence.getLastImportState.mockReturnValueOnce(read.promise);
    const { logic, warn } = createLandingLogic({ persistence });

    const started = logic.initialize();
    await settled();
    const cleanup = logic.cleanup();
    read.reject(new Error("Storage unavailable"));
    await started.catch(() => undefined);
    await cleanup;
    await settled();

    expect(warn).not.toHaveBeenCalled();
  });

  it("does not log a failed refresh of restored books after the page closes", async () => {
    const { persistence, saved } = createPersistence({
      lastImportState: storedImportState({
        bookMetadata: parseKindleClippingsText(CLIPPINGS_TEXT).books,
        bookMetadataEnrichmentStatus: "not-requested",
      }),
    });
    const { logic, enrichBooks, warn } = createLandingLogic({ persistence });
    const enrichment = deferred<never>();
    enrichBooks.mockReturnValueOnce(enrichment.promise);

    const started = logic.initialize();
    await settled();
    expect(enrichBooks).toHaveBeenCalledTimes(1);
    const cleanup = logic.cleanup();
    enrichment.reject(new Error("Google Books quota"));
    await started.catch(() => undefined);
    await cleanup;
    await settled();

    expect(warn).not.toHaveBeenCalled();
    expect(saved).toEqual([]);
  });
});

describe("KindleClippingsToolLandingLogic restart during a refresh", () => {
  async function restartDuringFailedRefresh(
    secondRead: (
      persistence: ReturnType<typeof createPersistence>["persistence"],
    ) => void,
  ) {
    const { persistence } = createPersistence({
      lastImportState: storedImportState({
        bookMetadata: parseKindleClippingsText(CLIPPINGS_TEXT).books,
        bookMetadataEnrichmentStatus: "not-requested",
      }),
    });
    const { logic, enrichBooks } = createLandingLogic({ persistence });
    const enrichment = deferred<never>();
    enrichBooks.mockReturnValueOnce(enrichment.promise);

    const started = logic.initialize();
    await settled();
    expect(logic.state.status).toBe("enriching");
    const cleanup = logic.cleanup();
    secondRead(persistence);
    const restarted = logic.initialize();
    enrichment.reject(new Error("Google Books quota"));
    await started.catch(() => undefined);
    await cleanup;
    await restarted;
    await settled();
    return logic;
  }

  it("ends the enriching status when the read of the restart fails", async () => {
    const logic = await restartDuringFailedRefresh((persistence) => {
      persistence.getLastImportState.mockRejectedValueOnce(
        new Error("Storage unavailable"),
      );
    });

    expect(logic.state.status).toBe("success");
  });

  it("ends the enriching status when the restart finds no stored import", async () => {
    const logic = await restartDuringFailedRefresh((persistence) => {
      persistence.getLastImportState.mockResolvedValueOnce(null);
    });

    expect(logic.state.status).toBe("success");
  });
});

describe("createKindleClippingBookEnricher", () => {
  it("asks once per title and authors and maps the metadata back to each book", async () => {
    const parsed = parseKindleClippingsText(CLIPPINGS_TEXT);
    const duplicate = {
      ...parsed.books[0],
      clientBookKey: "thinking fast and slow::daniel kahneman::2",
      title: "Thinking,  Fast and Slow",
    };
    const requests: unknown[] = [];
    const enrich = createKindleClippingBookEnricher(async (books) => {
      requests.push(books);
      return [
        {
          clientBookKey: "server-key",
          title: "thinking, fast and slow",
          authors: ["daniel kahneman"],
          publisher: "Farrar, Straus and Giroux",
        },
        { ...parsed.books[1], publisher: "Avery" },
      ];
    });

    const books = await enrich({
      ...parsed,
      books: [...parsed.books, duplicate],
    });

    expect(requests).toEqual([parsed.books]);
    expect(books).toEqual([
      {
        clientBookKey: THINKING_KEY,
        title: "thinking, fast and slow",
        authors: ["daniel kahneman"],
        publisher: "Farrar, Straus and Giroux",
      },
      { ...parsed.books[1], publisher: "Avery" },
      {
        clientBookKey: duplicate.clientBookKey,
        title: "thinking, fast and slow",
        authors: ["daniel kahneman"],
        publisher: "Farrar, Straus and Giroux",
      },
    ]);
    expect(await enrich({ ...parsed, books: [] })).toEqual([]);
    expect(requests).toHaveLength(1);
  });
});
