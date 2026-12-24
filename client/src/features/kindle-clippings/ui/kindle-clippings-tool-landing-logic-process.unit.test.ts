import { describe, expect, it } from "vitest";
import type { KindleClippingBookMetadata } from "@app/common/features/kindle-clippings/types";
import {
  ATOMIC_KEY,
  CLIPPINGS_TEXT,
  NOW_MS,
  THINKING_KEY,
  createLandingLogic,
  createPersistence,
  deferred,
  enrichedMetadata,
  fileList,
  settled,
  textFile,
} from "./test-kindle-clippings-tool-landing-logic";

const ENRICHMENT_NOTICE =
  "Parsed locally. Google Books enrichment is unavailable right now.";

describe("KindleClippingsToolLandingLogic processText", () => {
  it("parses, enriches and saves the clippings and the parse time", async () => {
    const { persistence, saved } = createPersistence();
    const { logic, enrichBooks } = createLandingLogic({ persistence });
    await logic.initialize();

    await logic.processText(CLIPPINGS_TEXT);

    expect(enrichBooks).toHaveBeenCalledTimes(1);
    expect(logic.state).toMatchObject({
      status: "success",
      parseState: "success",
      parseError: null,
      error: null,
      notice: null,
      sourceText: CLIPPINGS_TEXT,
      lastSuccessfulParseAt: NOW_MS,
      bookMetadataEnrichmentStatus: "complete",
      selectedBookKey: THINKING_KEY,
      canExport: true,
      saveTimestampState: "success",
      persistImportState: "success",
    });
    expect(logic.state.dateFilterFromPresetOptions.map(({ id }) => id)).toEqual(
      ["beginning", "last-success", "custom"],
    );
    expect(logic.state.books.map((book) => book.highlights.length)).toEqual([
      2, 1,
    ]);
    expect(logic.state.books[0].publisher).toBe("Farrar, Straus and Giroux");
    expect(
      logic.state.visibleClippingEntities.map(({ entity }) => entity.id),
    ).toEqual([
      `kindle-clipping:${THINKING_KEY}:0`,
      `kindle-clipping:${THINKING_KEY}:1`,
    ]);
    expect(
      Object.keys(logic.state.resultEntities.contentEntitiesById),
    ).toHaveLength(8);
    expect(persistence.storeLastSuccessfulParseTime).toHaveBeenCalledWith(
      NOW_MS,
    );
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      savedAt: NOW_MS,
      sourceText: CLIPPINGS_TEXT,
      filename: null,
      format: "json",
      lastSuccessfulParseAt: NOW_MS,
      bookMetadataEnrichmentStatus: "complete",
      selectedBookKey: THINKING_KEY,
      notice: null,
    });
    expect(saved[0].bookMetadata[0]).not.toHaveProperty("highlights");
    expect(saved[0].bookMetadata[0].isbn_13).toEqual(["9780374533557"]);
  });

  it("keeps the parse time but not the import when the import state is not kept", async () => {
    const { persistence, saved } = createPersistence();
    const { logic } = createLandingLogic({
      persistence,
      inputs: { persistImportState: false },
    });
    await logic.initialize();

    await logic.processText(CLIPPINGS_TEXT);
    await settled();

    expect(logic.state.status).toBe("success");
    expect(persistence.storeLastSuccessfulParseTime).toHaveBeenCalledWith(
      NOW_MS,
    );
    expect(saved).toEqual([]);
  });

  it("rejects an empty text", async () => {
    const { logic } = createLandingLogic();

    await logic.processText("   ");

    expect(logic.state).toMatchObject({
      status: "error",
      parseState: "error",
      error: "Paste or upload a My Clippings.txt file first.",
    });
  });

  it("filters the clippings by the date range", async () => {
    const { logic } = createLandingLogic();
    logic.setDateFilterFromTimestamp(new Date(2026, 0, 1).getTime());

    await logic.processText(CLIPPINGS_TEXT);

    expect(logic.state.books.map((book) => book.clientBookKey)).toEqual([
      ATOMIC_KEY,
    ]);

    logic.setDateFilterToTimestamp(new Date(2026, 0, 5).getTime());
    await logic.processText(CLIPPINGS_TEXT);

    expect(logic.state).toMatchObject({
      status: "error",
      parseError: "No Kindle clippings were found for this date filter.",
      parsed: null,
      books: [],
      canExport: false,
    });
  });

  it("keeps the local parse and shows a notice when the enrichment fails", async () => {
    const { persistence, saved } = createPersistence();
    const { logic, enrichBooks, warn } = createLandingLogic({ persistence });
    enrichBooks.mockRejectedValueOnce(new Error("Google Books quota"));

    await logic.processText(CLIPPINGS_TEXT);

    expect(logic.state).toMatchObject({
      status: "success",
      notice: ENRICHMENT_NOTICE,
      bookMetadataEnrichmentStatus: "not-requested",
      parseState: "success",
    });
    expect(logic.state.books[0].publisher).toBeUndefined();
    expect(warn).toHaveBeenCalledWith(
      "Failed to enrich Kindle clipping books",
      {
        error: new Error("Google Books quota"),
      },
    );
    expect(saved[0]).toMatchObject({ notice: ENRICHMENT_NOTICE });
  });

  it("does not enrich when the enrichment is off", async () => {
    const { logic, enrichBooks } = createLandingLogic();
    logic.onEnrichChange(false);

    await logic.processText(CLIPPINGS_TEXT);

    expect(enrichBooks).not.toHaveBeenCalled();
    expect(logic.state.bookMetadataEnrichmentStatus).toBe("not-requested");
  });

  it("applies the current query to the parse without enrichment", async () => {
    const { logic } = createLandingLogic();
    logic.onEnrichChange(false);
    logic.setQuery("systems");

    await logic.processText(CLIPPINGS_TEXT);

    expect(logic.state.visibleBooks.map((book) => book.clientBookKey)).toEqual([
      ATOMIC_KEY,
    ]);
    expect(logic.state.selectedBookKey).toBe(ATOMIC_KEY);
  });

  it("uses the book that the user selects during the enrichment of a parse", async () => {
    const { logic, enrichBooks } = createLandingLogic();
    const enrichment = deferred<KindleClippingBookMetadata[]>();
    enrichBooks.mockReturnValueOnce(enrichment.promise);

    const processed = logic.processText(CLIPPINGS_TEXT);
    await settled();
    expect(logic.state.status).toBe("enriching");
    logic.setSelectedBookKey(ATOMIC_KEY);
    enrichment.resolve(enrichedMetadata(logic.state.parsed!));
    await processed;

    expect(logic.state.selectedBookKey).toBe(ATOMIC_KEY);
    expect(logic.state.books[0].publisher).toBe("Farrar, Straus and Giroux");
  });

  it("uses the query that the user types during the enrichment of a parse", async () => {
    const { logic, enrichBooks } = createLandingLogic();
    const enrichment = deferred<KindleClippingBookMetadata[]>();
    enrichBooks.mockReturnValueOnce(enrichment.promise);

    const processed = logic.processText(CLIPPINGS_TEXT);
    await settled();
    logic.setQuery("systems");
    enrichment.resolve(enrichedMetadata(logic.state.parsed!));
    await processed;

    expect(logic.state.visibleBooks.map((book) => book.clientBookKey)).toEqual([
      ATOMIC_KEY,
    ]);
  });

  it("reports a failed save of the parse time", async () => {
    const { persistence } = createPersistence();
    persistence.storeLastSuccessfulParseTime.mockRejectedValueOnce(
      new Error("Quota exceeded"),
    );
    const { logic, capturedErrors } = createLandingLogic({ persistence });

    await logic.processText(CLIPPINGS_TEXT);

    expect(logic.state).toMatchObject({
      parseState: "success",
      saveTimestampState: "error",
      saveTimestampError: "Quota exceeded",
    });
    expect(capturedErrors).toEqual([
      {
        error: new Error("Quota exceeded"),
        context: "kindle-clippings:save-timestamp",
      },
    ]);
  });

  it("keeps the import on the page when its save fails, and reports it one time", async () => {
    const { persistence } = createPersistence();
    persistence.saveLastImportState.mockRejectedValueOnce(
      new Error("Quota exceeded"),
    );
    const { logic, capturedErrors } = createLandingLogic({ persistence });

    await logic.processText(CLIPPINGS_TEXT);

    expect(logic.state).toMatchObject({
      status: "success",
      parseState: "success",
      persistImportState: "error",
      persistImportError: "Quota exceeded",
      saveTimestampState: "success",
    });
    expect(logic.state.books).toHaveLength(2);
    expect(capturedErrors).toEqual([
      {
        error: new Error("Quota exceeded"),
        context: "kindle-clippings:write-import-state",
      },
    ]);
  });

  it("saves the import of a closed page when the save of the parse time fails", async () => {
    const { persistence, saved } = createPersistence();
    persistence.storeLastSuccessfulParseTime.mockRejectedValueOnce(
      new Error("Quota exceeded"),
    );
    const { logic, enrichBooks, capturedErrors } = createLandingLogic({
      persistence,
    });
    const enrichment = deferred<KindleClippingBookMetadata[]>();
    enrichBooks.mockReturnValueOnce(enrichment.promise);
    await logic.initialize();

    const processing = logic.processText(CLIPPINGS_TEXT);
    const parsed = logic.state.parsed!;
    await logic.cleanup();
    enrichment.resolve(enrichedMetadata(parsed));
    await processing;

    expect(saved).toHaveLength(1);
    expect(capturedErrors).toEqual([
      {
        error: new Error("Quota exceeded"),
        context: "kindle-clippings:save-timestamp",
      },
    ]);
  });

  it("reports a failed save of a closed page one time and does not try it again", async () => {
    const { persistence } = createPersistence();
    const { logic, enrichBooks, capturedErrors } = createLandingLogic({
      persistence,
    });
    logic.onEnrichChange(false);
    await logic.initialize();
    await logic.processText(CLIPPINGS_TEXT);
    persistence.saveLastImportState.mockClear();
    persistence.saveLastImportState.mockRejectedValue(
      new Error("Quota exceeded"),
    );
    const enrichment = deferred<KindleClippingBookMetadata[]>();
    enrichBooks.mockReturnValueOnce(enrichment.promise);

    logic.onEnrichChange(true);
    await logic.cleanup();
    enrichment.resolve(enrichedMetadata(logic.state.parsed!));
    await expect.poll(() => capturedErrors).toHaveLength(1);
    await settled();

    expect(persistence.saveLastImportState).toHaveBeenCalledTimes(1);
    expect(capturedErrors).toHaveLength(1);
  });

  it("finishes the save of an import after the page closes during the enrichment", async () => {
    const { persistence, saved } = createPersistence();
    const { logic, enrichBooks } = createLandingLogic({ persistence });
    const enrichment = deferred<never>();
    enrichBooks.mockReturnValueOnce(enrichment.promise);
    await logic.initialize();

    const processing = logic.processText(CLIPPINGS_TEXT);
    await logic.cleanup();
    enrichment.reject(new Error("Network lost"));
    await processing;

    expect(persistence.storeLastSuccessfulParseTime).toHaveBeenCalledWith(
      NOW_MS,
    );
    expect(saved).toHaveLength(1);
    expect(saved[0].notice).toBe(ENRICHMENT_NOTICE);
  });
});

describe("KindleClippingsToolLandingLogic files", () => {
  it("reads a chosen text file and processes it", async () => {
    const { logic } = createLandingLogic();
    const target = {
      files: fileList(textFile("My Clippings.txt", CLIPPINGS_TEXT)),
      value: "C:\\fakepath\\My Clippings.txt",
    };

    logic.onInputChange({ target });
    await settled();
    await settled();

    expect(target.value).toBe("");
    expect(logic.state).toMatchObject({
      filename: "My Clippings.txt",
      readFileState: "success",
      sourceText: CLIPPINGS_TEXT,
      status: "success",
    });
  });

  it("refuses a file that is not plain text", () => {
    const { logic } = createLandingLogic();

    logic.onInputChange({
      target: {
        files: fileList(textFile("cover.png", "png", "image/png")),
        value: "cover.png",
      },
    });

    expect(logic.state).toMatchObject({
      status: "error",
      error: "Choose a plain text My Clippings.txt file.",
      filename: null,
    });
  });

  it("accepts a .txt file with another type and ignores an empty choice", async () => {
    const { logic } = createLandingLogic();

    logic.onInputChange({ target: { files: null, value: "" } });
    expect(logic.state.readFileState).toBe("pristine");

    logic.onInputChange({
      target: {
        files: fileList(
          textFile("My Clippings.txt", CLIPPINGS_TEXT, "application/octet"),
        ),
        value: "x",
      },
    });
    await settled();
    expect(logic.state.readFileState).toBe("success");
  });

  it("records a failed file read", async () => {
    const { logic } = createLandingLogic();
    const file = textFile("My Clippings.txt", CLIPPINGS_TEXT);
    file.text = () => Promise.reject(new Error("File was removed"));

    logic.onDrop({
      preventDefault: () => {},
      dataTransfer: { files: fileList(file) },
    });
    await settled();

    expect(logic.state).toMatchObject({
      filename: "My Clippings.txt",
      readFileState: "error",
      readFileError: "File was removed",
    });
  });

  it("processes a dropped file and prevents the browser default", async () => {
    const { logic } = createLandingLogic();
    let prevented = 0;

    logic.onDragOver({ preventDefault: () => (prevented += 1) });
    logic.onDrop({
      preventDefault: () => (prevented += 1),
      dataTransfer: { files: fileList(textFile("a.txt", CLIPPINGS_TEXT)) },
    });
    await settled();
    await settled();

    expect(prevented).toBe(2);
    expect(logic.state.status).toBe("success");
    logic.onDrop({ preventDefault: () => {}, dataTransfer: { files: null } });
    expect(logic.state.filename).toBe("a.txt");
  });

  it("onParseClick processes the current source text", async () => {
    const { logic } = createLandingLogic();
    logic.setSourceText(CLIPPINGS_TEXT);

    logic.onParseClick();
    await settled();

    expect(logic.state.books).toHaveLength(2);
  });
});

describe("KindleClippingsToolLandingLogic onEnrichChange", () => {
  it("enriches a parsed import when the enrichment turns on and saves it", async () => {
    const { persistence, saved } = createPersistence();
    const { logic, enrichBooks } = createLandingLogic({ persistence });
    logic.onEnrichChange(false);
    await logic.processText(CLIPPINGS_TEXT);
    saved.length = 0;

    logic.onEnrichChange(true);
    expect(logic.state).toMatchObject({
      shouldEnrich: true,
      enrichState: "running",
      status: "enriching",
    });
    await settled();

    expect(enrichBooks).toHaveBeenCalledTimes(1);
    expect(logic.state).toMatchObject({
      enrichState: "success",
      status: "success",
      bookMetadataEnrichmentStatus: "complete",
    });
    expect(logic.state.books[0].publisher).toBe("Farrar, Straus and Giroux");
    expect(saved).toHaveLength(1);
    expect(saved[0].bookMetadataEnrichmentStatus).toBe("complete");
  });

  it("shows a notice when the enrichment that turned on fails", async () => {
    const { persistence, saved } = createPersistence();
    const { logic, enrichBooks, warn } = createLandingLogic({ persistence });
    logic.onEnrichChange(false);
    await logic.processText(CLIPPINGS_TEXT);
    saved.length = 0;
    enrichBooks.mockRejectedValueOnce(new Error("Google Books quota"));

    logic.onEnrichChange(true);
    await settled();

    expect(logic.state).toMatchObject({
      enrichState: "error",
      enrichError: "Google Books quota",
      notice: ENRICHMENT_NOTICE,
      status: "success",
    });
    expect(warn).toHaveBeenCalledWith(
      "Failed to enrich Kindle clipping books",
      {
        error: new Error("Google Books quota"),
      },
    );
    expect(saved).toHaveLength(1);
    expect(saved[0].notice).toBe(ENRICHMENT_NOTICE);
  });

  it("saves the enrichment choice and logs the failure after the page closes", async () => {
    const { persistence, saved } = createPersistence();
    const { logic, enrichBooks, warn } = createLandingLogic({ persistence });
    await logic.initialize();
    logic.onEnrichChange(false);
    await logic.processText(CLIPPINGS_TEXT);
    expect(saved.at(-1)?.shouldEnrich).toBe(false);
    saved.length = 0;
    const enrichment = deferred<never>();
    enrichBooks.mockReturnValueOnce(enrichment.promise);

    logic.onEnrichChange(true);
    await logic.cleanup();
    enrichment.reject(new Error("Google Books quota"));
    await settled();

    expect(warn).toHaveBeenCalledWith(
      "Failed to enrich Kindle clipping books",
      { error: new Error("Google Books quota") },
    );
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      shouldEnrich: true,
      notice: ENRICHMENT_NOTICE,
    });
  });

  it("uses the book that the user selects during the enrichment", async () => {
    const { persistence, saved } = createPersistence();
    const { logic, enrichBooks } = createLandingLogic({ persistence });
    logic.onEnrichChange(false);
    await logic.processText(CLIPPINGS_TEXT);
    const enrichment = deferred<KindleClippingBookMetadata[]>();
    enrichBooks.mockReturnValueOnce(enrichment.promise);

    logic.onEnrichChange(true);
    logic.setSelectedBookKey(ATOMIC_KEY);
    enrichment.resolve(enrichedMetadata(logic.state.parsed!));
    await settled();

    expect(logic.state.selectedBookKey).toBe(ATOMIC_KEY);
    expect(logic.state.books[0].publisher).toBe("Farrar, Straus and Giroux");
    expect(saved.at(-1)?.selectedBookKey).toBe(ATOMIC_KEY);
  });

  it("drops the enrichment result when the user starts over during the enrichment", async () => {
    const { logic, enrichBooks } = createLandingLogic();
    logic.onEnrichChange(false);
    await logic.processText(CLIPPINGS_TEXT);
    const enrichment = deferred<KindleClippingBookMetadata[]>();
    enrichBooks.mockReturnValueOnce(enrichment.promise);

    logic.onEnrichChange(true);
    const parsed = logic.state.parsed!;
    logic.onNewClick();
    enrichment.resolve(enrichedMetadata(parsed));
    await settled();

    expect(logic.state).toMatchObject({
      status: "pristine",
      parsed: null,
      books: [],
      bookMetadataEnrichmentStatus: "not-requested",
    });
  });

  it("returns to the plain book metadata when the enrichment turns off", async () => {
    const { persistence, saved } = createPersistence();
    const { logic } = createLandingLogic({ persistence });
    await logic.processText(CLIPPINGS_TEXT);
    saved.length = 0;

    logic.onEnrichChange(false);

    expect(logic.state).toMatchObject({
      shouldEnrich: false,
      enrichState: "pristine",
      bookMetadataEnrichmentStatus: "not-requested",
    });
    expect(logic.state.books[0].publisher).toBeUndefined();
    await settled();
    expect(saved[0].bookMetadataEnrichmentStatus).toBe("not-requested");
  });
});
