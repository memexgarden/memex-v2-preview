import { describe, expect, it } from "vitest";
import {
  ATOMIC_KEY,
  CLIPPINGS_TEXT,
  END_OF_NOW_DAY,
  NOW_MS,
  THINKING_KEY,
  createLandingLogic,
  createPersistence,
  deferred,
  settled,
} from "./test-kindle-clippings-tool-landing-logic";

describe("KindleClippingsToolLandingLogic view settings", () => {
  it("toggles the format and saves it with the import", async () => {
    const { persistence, saved } = createPersistence();
    const { logic } = createLandingLogic({ persistence });
    await logic.processText(CLIPPINGS_TEXT);
    saved.length = 0;

    logic.selectFormat("json");
    expect(logic.state.format).toBe("csv");
    logic.selectFormat("json");
    expect(logic.state.format).toBe("json");
    logic.setFormat("csv");

    await expect
      .poll(() => saved.map((state) => state.format))
      .toEqual(["csv", "json", "csv"]);
  });

  it("does not save the format before a parse", async () => {
    const { persistence } = createPersistence();
    const { logic } = createLandingLogic({ persistence });

    logic.setFormat("csv");
    await settled();

    expect(persistence.saveLastImportState).not.toHaveBeenCalled();
  });

  it("filters the books and the clippings by the query and keeps a valid selection", async () => {
    const { persistence, saved } = createPersistence();
    const { logic } = createLandingLogic({ persistence });
    await logic.processText(CLIPPINGS_TEXT);
    saved.length = 0;

    logic.setQuery("focusing");
    expect(logic.state.visibleBooks.map((book) => book.clientBookKey)).toEqual([
      THINKING_KEY,
    ]);
    expect(
      logic.state.visibleClippingEntities.map(({ entity }) => entity.text),
    ).toEqual(["Focusing illusion"]);

    logic.setQuery("kahneman");
    expect(logic.state.visibleClippingEntities).toHaveLength(2);

    logic.setSelectedBookKey(ATOMIC_KEY);
    expect(logic.state.selectedBookKey).toBe(THINKING_KEY);

    logic.setQuery("");
    logic.setSelectedBookKey(ATOMIC_KEY);
    expect(logic.state.selectedBook?.title).toBe("Atomic Habits");

    await expect.poll(() => saved).toHaveLength(5);
    expect(
      saved.map(({ query, selectedBookKey }) => [query, selectedBookKey]),
    ).toEqual([
      ["focusing", THINKING_KEY],
      ["kahneman", THINKING_KEY],
      ["kahneman", THINKING_KEY],
      ["", THINKING_KEY],
      ["", ATOMIC_KEY],
    ]);
  });

  it("sets the date filter presets and timestamps", async () => {
    const lastParse = new Date(2026, 0, 12).getTime();
    const { persistence } = createPersistence({
      lastSuccessfulParseAt: lastParse,
    });
    const { logic } = createLandingLogic({ persistence });
    await logic.initialize();

    logic.onDateFilterFromPresetToggle();
    expect(logic.state.isDateFilterFromPresetOpen).toBe(true);
    logic.setDateFilterFromPreset("last-success");
    expect(logic.state).toMatchObject({
      dateFilterFromPreset: "last-success",
      dateFilterFromTimestamp: lastParse,
      isDateFilterFromPresetOpen: false,
    });
    logic.setDateFilterFromPreset("custom");
    expect(logic.state.dateFilterFromTimestamp).toBe(lastParse);
    logic.setDateFilterFromPreset("unknown");
    expect(logic.state).toMatchObject({
      dateFilterFromPreset: "beginning",
      dateFilterFromTimestamp: undefined,
    });
    logic.setDateFilterFromTimestamp(lastParse);
    expect(logic.state.dateFilterFromPreset).toBe("custom");
    logic.setDateFilterFromTimestamp(undefined);
    expect(logic.state.dateFilterFromPreset).toBe("beginning");

    logic.onDateFilterToPresetToggle();
    logic.setDateFilterToTimestamp(lastParse);
    expect(logic.state).toMatchObject({
      dateFilterToPreset: "custom",
      dateFilterToTimestamp: lastParse,
      isDateFilterToPresetOpen: true,
    });
    logic.setDateFilterToPreset("today");
    expect(logic.state).toMatchObject({
      dateFilterToPreset: "today",
      dateFilterToTimestamp: END_OF_NOW_DAY,
      isDateFilterToPresetOpen: false,
    });
    logic.setDateFilterToPreset("custom");
    expect(logic.state.dateFilterToTimestamp).toBe(END_OF_NOW_DAY);
  });

  it("opens and closes the date filter popovers and keeps their anchors", () => {
    const { logic } = createLandingLogic();
    const anchor = { id: "anchor" } as unknown as HTMLButtonElement;

    logic.onDateFilterToggle();
    logic.setDateFilterButtonElement(anchor);
    logic.setFromPresetButtonElement(anchor);
    logic.setToPresetButtonElement(anchor);
    expect(logic.state).toMatchObject({
      isDateFilterOpen: true,
      dateFilterButtonElement: anchor,
      fromPresetButtonElement: anchor,
      toPresetButtonElement: anchor,
    });

    logic.onDateFilterFromPresetToggle();
    logic.onDateFilterFromPresetClose();
    logic.onDateFilterToPresetToggle();
    logic.onDateFilterToPresetClose();
    logic.onDateFilterClose();
    expect(logic.state).toMatchObject({
      isDateFilterOpen: false,
      isDateFilterFromPresetOpen: false,
      isDateFilterToPresetOpen: false,
    });
  });
});

describe("KindleClippingsToolLandingLogic actions", () => {
  it("downloads the export as CSV or JSON only when it has books", async () => {
    const { logic, downloadText } = createLandingLogic();

    logic.onDownloadCsvClick();
    expect(downloadText).not.toHaveBeenCalled();

    await logic.processText(CLIPPINGS_TEXT);
    logic.onDownloadCsvClick();
    logic.onDownloadJsonClick();

    expect(downloadText.mock.calls.map(([call]) => call.filename)).toEqual([
      "kindle-my-clippings.csv",
      "kindle-my-clippings.json",
    ]);
    expect(downloadText.mock.calls[0][0].contentType).toBe(
      "text/csv;charset=utf-8",
    );
    expect(downloadText.mock.calls[1][0].contentType).toBe(
      "application/json;charset=utf-8",
    );
    expect(downloadText.mock.calls[0][0].text).toContain(
      "Farrar, Straus and Giroux",
    );
    const json = JSON.parse(downloadText.mock.calls[1][0].text);
    expect(json.map((book: { title: string }) => book.title)).toEqual([
      "Thinking, Fast and Slow",
      "Atomic Habits",
    ]);
  });

  it("saves the import with its start time and opens the dashboard", async () => {
    const previous = new Date(2026, 0, 2).getTime();
    const { persistence, saved } = createPersistence({
      lastManualImportStartedAt: previous,
    });
    const { logic, redirectTo } = createLandingLogic({ persistence });
    await logic.processText(CLIPPINGS_TEXT);
    saved.length = 0;

    await logic.onSaveAndSearchClick();

    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      manualImportStartedAt: NOW_MS,
      previousManualImportStartedAt: previous,
    });
    expect(redirectTo).toHaveBeenCalledWith("/dashboard?kindleImport=auth");
    expect(logic.state.saveAndSearchState).toBe("success");
  });

  it("reports a save and search without storage or without clippings", async () => {
    const withoutStorage = createLandingLogic();
    await withoutStorage.logic.onSaveAndSearchClick();
    expect(withoutStorage.logic.state).toMatchObject({
      saveAndSearchState: "error",
      saveAndSearchError: "Kindle import storage is unavailable.",
    });
    expect(withoutStorage.capturedErrors).toEqual([
      {
        error: new Error("Kindle import storage is unavailable."),
        context: "kindle-clippings:save-and-search",
      },
    ]);

    const { persistence } = createPersistence();
    const empty = createLandingLogic({ persistence });
    await empty.logic.onSaveAndSearchClick();
    expect(empty.logic.state.saveAndSearchError).toBe(
      "There are no Kindle clippings to save.",
    );
    expect(empty.redirectTo).not.toHaveBeenCalled();
  });

  it("starts over and deletes the stored import", async () => {
    const { persistence } = createPersistence();
    const { logic } = createLandingLogic({ persistence });
    await logic.processText(CLIPPINGS_TEXT);

    logic.onNewClick();

    expect(logic.state).toMatchObject({
      sourceText: "",
      filename: null,
      status: "pristine",
      parsed: null,
      books: [],
      canExport: false,
      query: "",
    });
    await settled();
    expect(persistence.deleteLastImportState).toHaveBeenCalledTimes(1);
  });

  it("does not start over during a save and search", async () => {
    const { persistence } = createPersistence();
    const read = deferred<number | null>();
    persistence.getLastManualImportStartedAt.mockReturnValueOnce(read.promise);
    const { logic } = createLandingLogic({ persistence });
    await logic.processText(CLIPPINGS_TEXT);

    const saving = logic.onSaveAndSearchClick();
    logic.onNewClick();
    expect(logic.state.sourceText).toBe(CLIPPINGS_TEXT);
    read.resolve(null);
    await saving;

    expect(persistence.deleteLastImportState).not.toHaveBeenCalled();
  });

  it("reports a failed import state write and keeps the queue open", async () => {
    const { persistence, saved } = createPersistence();
    const { logic, capturedErrors } = createLandingLogic({ persistence });
    await logic.processText(CLIPPINGS_TEXT);
    persistence.saveLastImportState.mockRejectedValueOnce(
      new Error("Quota exceeded"),
    );
    saved.length = 0;

    logic.setFormat("csv");
    logic.setQuery("habits");
    await expect.poll(() => saved).toHaveLength(1);

    expect(capturedErrors).toEqual([
      {
        error: new Error("Quota exceeded"),
        context: "kindle-clippings:write-import-state",
      },
    ]);
    expect(saved.map((state) => state.query)).toEqual(["habits"]);
    expect(logic.state.persistImportState).toBe("success");
  });

  it("keeps a queued write running after the page closes", async () => {
    const { persistence, saved } = createPersistence();
    const { logic } = createLandingLogic({ persistence });
    await logic.initialize();
    await logic.processText(CLIPPINGS_TEXT);
    saved.length = 0;

    logic.setQuery("habits");
    await logic.cleanup();
    await settled();

    expect(saved.map((state) => state.query)).toEqual(["habits"]);
  });
});
