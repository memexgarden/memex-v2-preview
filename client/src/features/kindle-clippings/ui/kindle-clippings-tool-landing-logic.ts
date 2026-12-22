import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import { Logic } from "@app/common/features/core/logic/logic";
import type {
  FileDragOverEvent,
  FileDropEvent,
  FileInputChangeEvent,
  KindleClippingsToolLandingLogicDependencies,
  KindleClippingsToolLandingLogicState,
} from "./kindle-clippings-tool-landing-types";
import { parseKindleClippingsText } from "@/features/kindle-clippings";
import type {
  KindleClippingBookCandidate,
  KindleClippingBookMetadata,
  KindleClippingsBookExport,
  KindleClippingsOutputFormat,
  KindleClippingsParseResult,
} from "@app/common/features/kindle-clippings/types";
import type { BackgroundModuleRemoteInterfaces } from "@/background-worker/types";
import {
  KINDLE_IMPORT_AUTH_QUERY_PARAM,
  KINDLE_IMPORT_AUTH_QUERY_VALUE,
} from "@/features/kindle-import/types";
import {
  type KindleClippingsDateFilterFromPreset,
  type KindleClippingsDateFilterToPreset,
  type StoredKindleClippingsImportState,
} from "@/features/kindle-clippings/storage/import-state";
import {
  buildCompiledResultState,
  getEmptyCompiledResultState,
  getKindleClippingsExportContentType,
  getKindleClippingsOutput,
  getPlainBookMetadata,
  getSelectedBookView,
} from "../utils/kindle-clippings-book-view";
import {
  getBookLookupKey,
  getUniqueBookLookupCandidates,
  toCandidateMetadata,
} from "../utils/kindle-clippings-book-lookup";
import {
  filterKindleClippingsByDateRange,
  getDateFilterFromPresetOptions,
  getDateFilterToPresetOptions,
  getEndOfTodayTimestamp,
} from "../utils/kindle-clippings-date-filter";
import {
  canRestoreImportState,
  shouldRefreshRestoredImportState,
} from "../utils/kindle-clippings-restore-checks";

export type {
  KindleClippingsDateFilterFromPreset,
  KindleClippingsDateFilterToPreset,
} from "@/features/kindle-clippings/storage/import-state";
export { createKindleClippingsToolLandingLogicDependencies } from "./kindle-clippings-tool-landing-dependencies";
export type {
  KindleClippingCardEntity,
  KindleClippingsDatePresetOption,
  KindleClippingsToolLandingLogicDependencies,
  KindleClippingsToolLandingLogicState,
  KindleResultEntities,
} from "./kindle-clippings-tool-landing-types";

type StoreLastImportStateOverrides =
  Partial<KindleClippingsToolLandingLogicState> & {
    manualImportStartedAt?: number;
    previousManualImportStartedAt?: number | null;
  };

export type KindleClippingBookMetadataBatchFetcher = (
  books: KindleClippingBookCandidate[],
) => Promise<KindleClippingBookMetadata[]>;

export function createKindleClippingBookEnricher(
  fetchBookMetadataBatch: KindleClippingBookMetadataBatchFetcher,
): (
  parsed: KindleClippingsParseResult,
) => Promise<KindleClippingBookMetadata[]> {
  return async (parsed) => {
    if (parsed.books.length === 0) {
      return [];
    }

    const uniqueBooks = getUniqueBookLookupCandidates(parsed.books);
    const enrichedByClientBookKey = new Map<
      string,
      KindleClippingBookMetadata
    >();
    const enrichedByLookupKey = new Map<string, KindleClippingBookMetadata>();

    const enrichedBooks = await fetchBookMetadataBatch(uniqueBooks);
    for (const book of enrichedBooks) {
      enrichedByClientBookKey.set(book.clientBookKey, book);
      enrichedByLookupKey.set(getBookLookupKey(book), book);
    }

    return parsed.books.map((book) => {
      const metadata =
        enrichedByClientBookKey.get(book.clientBookKey) ??
        enrichedByLookupKey.get(getBookLookupKey(book));

      return toCandidateMetadata({
        candidate: book,
        metadata,
      });
    });
  };
}

export function getPlainKindleClippingBookMetadata(
  parsed: KindleClippingsParseResult,
): KindleClippingBookMetadata[] {
  return parsed.books.map((book) => ({ ...book }));
}

export function getBookMetadataForStorage(
  books: KindleClippingsBookExport[],
): KindleClippingBookMetadata[] {
  return books.map((book) => {
    const { highlights, ...metadata } = book;
    void highlights;
    return metadata;
  });
}

function getDefaultDeps(): Required<
  Pick<
    KindleClippingsToolLandingLogicDependencies,
    "enrichBooks" | "now" | "redirectTo"
  >
> {
  return {
    enrichBooks: async (parsed) => getPlainKindleClippingBookMetadata(parsed),
    now: () => new Date(),
    redirectTo: (url: string) => window.location.assign(url),
  };
}

type KindleClippingsToolLandingLogicDeps = {
  bgModules?: Pick<BackgroundModuleRemoteInterfaces, "errorHandling">;
  services: { logger: LoggerServiceInterface };
  initialInputs: KindleClippingsToolLandingLogicDependencies;
};

export class KindleClippingsToolLandingLogic extends Logic<
  KindleClippingsToolLandingLogicDeps,
  KindleClippingsToolLandingLogicState
> {
  private inputs: KindleClippingsToolLandingLogicDependencies;
  private lastImportStateSave: Promise<void> = Promise.resolve();

  constructor(deps: KindleClippingsToolLandingLogicDeps) {
    const props = deps.initialInputs;
    const now = props.now?.() ?? new Date();
    const shouldRestoreImportState =
      props.persistence != null && props.persistImportState !== false;

    super({
      deps,

      initialState: {
        loadTimestampState: "pristine",
        loadTimestampError: null,
        restoreState: "pristine",
        restoreError: null,
        enrichRestoredState: "pristine",
        enrichRestoredError: null,
        saveAndSearchState: "pristine",
        saveAndSearchError: null,
        persistImportState: "pristine",
        persistImportError: null,
        parseState: "pristine",
        parseError: null,
        enrichState: "pristine",
        enrichError: null,
        readFileState: "pristine",
        readFileError: null,
        saveTimestampState: "pristine",
        saveTimestampError: null,
        sourceText: "",
        filename: null,
        format: "json",
        shouldEnrich: true,
        dateFilterFromPreset: "beginning",
        dateFilterFromPresetOptions: getDateFilterFromPresetOptions(null),
        dateFilterFromTimestamp: undefined,
        dateFilterToPreset: "today",
        dateFilterToPresetOptions: getDateFilterToPresetOptions(),
        dateFilterToTimestamp: getEndOfTodayTimestamp(now),
        isDateFilterOpen: false,
        isDateFilterFromPresetOpen: false,
        isDateFilterToPresetOpen: false,
        dateFilterButtonElement: null,
        fromPresetButtonElement: null,
        toPresetButtonElement: null,
        lastSuccessfulParseAt: null,
        status: shouldRestoreImportState ? "restoring" : "pristine",
        error: null,
        notice: null,
        query: "",
        parsed: null,
        bookMetadataEnrichmentStatus: "not-requested",
        ...getEmptyCompiledResultState(props.uiCapabilities),
      },
    });
    this.inputs = props;
  }

  protected async onInitialize(): Promise<void> {
    const signal = this.signal;
    const persistence = this.inputs.persistence;

    await this.executeTask("loadTimestamp", async () => {
      try {
        if (persistence) {
          const lastSuccessfulParseAt =
            await persistence.getLastSuccessfulParseTime();
          this.setState({
            lastSuccessfulParseAt,
            dateFilterFromPresetOptions: getDateFilterFromPresetOptions(
              lastSuccessfulParseAt,
            ),
          });
        }
      } catch (storageError) {
        if (signal.aborted) return;
        this.deps.services.logger.warn(
          "Failed to load Kindle clipping parse timestamp",
          { error: storageError },
        );
        throw storageError;
      }
    });

    if (this.signal.aborted) return;
    await this.executeTask("restore", async () => {
      try {
        const storedImportState =
          persistence && this.inputs.persistImportState !== false
            ? await persistence.getLastImportState()
            : null;
        if (this.signal.aborted) return;
        if (canRestoreImportState(storedImportState)) {
          const lastSuccessfulParseAt = storedImportState.lastSuccessfulParseAt;
          this.setState({
            sourceText: storedImportState.sourceText,
            filename: storedImportState.filename,
            format: storedImportState.format,
            shouldEnrich: storedImportState.shouldEnrich,
            dateFilterFromPreset: storedImportState.dateFilterFromPreset,
            dateFilterFromTimestamp: storedImportState.dateFilterFromTimestamp,
            dateFilterToPreset: storedImportState.dateFilterToPreset,
            dateFilterToTimestamp: storedImportState.dateFilterToTimestamp,
            lastSuccessfulParseAt,
            dateFilterFromPresetOptions: getDateFilterFromPresetOptions(
              lastSuccessfulParseAt,
            ),
            status: "success",
            error: null,
            notice: storedImportState.notice,
            query: storedImportState.query,
            parsed: storedImportState.parsed,
            bookMetadataEnrichmentStatus:
              storedImportState.bookMetadataEnrichmentStatus ?? "not-requested",
            ...buildCompiledResultState({
              parsed: storedImportState.parsed,
              books: storedImportState.bookMetadata,
              selectedBookKey: storedImportState.selectedBookKey,
              query: storedImportState.query,
              imageSupport: this.inputs.imageSupport ?? null,
              uiCapabilities: this.inputs.uiCapabilities,
            }),
          });
          if (shouldRefreshRestoredImportState(storedImportState)) {
            await this.refreshRestoredImportStateMetadata(storedImportState);
          }
          return;
        }
      } catch (storageError) {
        if (signal.aborted) return;
        this.deps.services.logger.warn(
          "Failed to restore Kindle clipping import",
          { error: storageError },
        );
        throw storageError;
      }
    });

    if (this.state.status === "restoring") {
      this.setState({ status: "pristine" });
    }
  }

  private storeLastImportState = (
    overrides: StoreLastImportStateOverrides = {},
  ): Promise<void> => {
    const persistence = this.inputs.persistence;
    const state = {
      ...this.state,
      ...overrides,
    };
    const parsed = state.parsed;
    if (
      !persistence ||
      this.inputs.persistImportState === false ||
      !parsed ||
      !state.canExport ||
      (state.saveAndSearchState === "running" &&
        overrides.manualImportStartedAt == null)
    ) {
      return Promise.resolve();
    }

    const deps = { ...getDefaultDeps(), ...this.inputs };
    return this.queueImportStateWrite(async () => {
      await persistence.saveLastImportState({
        savedAt: deps.now().getTime(),
        sourceText: state.sourceText,
        filename: state.filename,
        format: state.format,
        shouldEnrich: state.shouldEnrich,
        dateFilterFromPreset: state.dateFilterFromPreset,
        dateFilterFromTimestamp: state.dateFilterFromTimestamp,
        dateFilterToPreset: state.dateFilterToPreset,
        dateFilterToTimestamp: state.dateFilterToTimestamp,
        lastSuccessfulParseAt: state.lastSuccessfulParseAt,
        manualImportStartedAt: state.manualImportStartedAt,
        previousManualImportStartedAt: state.previousManualImportStartedAt,
        parsed,
        bookMetadata: getBookMetadataForStorage(state.books),
        bookMetadataEnrichmentStatus: state.bookMetadataEnrichmentStatus,
        selectedBookKey: state.selectedBookKey,
        query: state.query,
        notice: state.notice,
      });
    });
  };

  private queueImportStateWrite(write: () => Promise<void>): Promise<void> {
    const result = this.lastImportStateSave.then(async () => {
      // Rule W: write even if the Logic has unmounted.
      const operation = Promise.resolve().then(write);
      const task = this.executeTask("persistImport", () => operation);
      try {
        await operation;
      } catch (error) {
        this.captureError(error, "kindle-clippings:write-import-state");
        throw error;
      } finally {
        await task;
      }
    });
    // The task records failures. Keep the queue open for the next write.
    this.lastImportStateSave = result.catch(() => {});
    return result;
  }

  private captureError(error: unknown, context: string): void {
    this.deps.bgModules?.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: { context, errorClass: "yellow" },
    });
  }

  private refreshRestoredImportStateMetadata = async (
    storedImportState: StoredKindleClippingsImportState,
  ): Promise<void> => {
    const signal = this.signal;
    await this.executeTask("enrichRestored", async () => {
      this.setState({ status: "enriching" });
      try {
        const deps = { ...getDefaultDeps(), ...this.inputs };
        const enrichedBooks = await deps.enrichBooks(storedImportState.parsed);
        const compiledState = buildCompiledResultState({
          parsed: storedImportState.parsed,
          books: enrichedBooks,
          selectedBookKey: storedImportState.selectedBookKey,
          query: storedImportState.query,
          imageSupport: this.inputs.imageSupport ?? null,
          uiCapabilities: this.inputs.uiCapabilities,
        });
        this.setState({
          ...compiledState,
          bookMetadataEnrichmentStatus: "complete",
          status: "success",
        });
        // The write queue records persistence failures separately.
        void this.storeLastImportState({
          parsed: storedImportState.parsed,
          ...compiledState,
          bookMetadataEnrichmentStatus: "complete",
          status: "success",
        });
      } catch (enrichmentError) {
        if (signal.aborted) return;
        this.deps.services.logger.warn(
          "Failed to refresh restored Kindle clipping book metadata",
          { error: enrichmentError },
        );
        this.setState({ status: "success" });
        throw enrichmentError;
      }
    });
  };

  setSourceText = (sourceText: string) => {
    this.setState({ sourceText });
  };

  selectFormat = (format: KindleClippingsOutputFormat) => {
    this.setFormat(
      format === this.state.format
        ? format === "json"
          ? "csv"
          : "json"
        : format,
    );
  };

  setFormat = (format: KindleClippingsOutputFormat) => {
    this.setState({ format });
    void this.storeLastImportState({ format });
  };

  setQuery = (query: string) => {
    const selectedBookView = getSelectedBookView({
      books: this.state.books,
      resultEntities: this.state.resultEntities,
      selectedBookKey: this.state.selectedBookKey,
      query,
    });
    this.setState({
      query,
      ...selectedBookView,
    });
    void this.storeLastImportState({
      query,
      ...selectedBookView,
    });
  };

  setSelectedBookKey = (selectedBookKey: string) => {
    const selectedBookView = getSelectedBookView({
      books: this.state.books,
      resultEntities: this.state.resultEntities,
      selectedBookKey,
      query: this.state.query,
    });
    this.setState(selectedBookView);
    void this.storeLastImportState(selectedBookView);
  };

  setDateFilterFromPreset = (value: string) => {
    const preset: KindleClippingsDateFilterFromPreset =
      value === "last-success"
        ? "last-success"
        : value === "custom"
          ? "custom"
          : "beginning";

    this.setState({
      dateFilterFromPreset: preset,
      isDateFilterFromPresetOpen: false,
      ...(preset === "beginning" ? { dateFilterFromTimestamp: undefined } : {}),
      ...(preset === "last-success"
        ? {
            dateFilterFromTimestamp:
              this.state.lastSuccessfulParseAt ?? undefined,
          }
        : {}),
    });
  };

  setDateFilterToPreset = (value: string) => {
    const preset: KindleClippingsDateFilterToPreset =
      value === "custom" ? "custom" : "today";
    const now = this.inputs.now?.() ?? new Date();

    this.setState({
      dateFilterToPreset: preset,
      isDateFilterToPresetOpen: false,
      ...(preset === "today"
        ? { dateFilterToTimestamp: getEndOfTodayTimestamp(now) }
        : {}),
    });
  };

  setDateFilterFromTimestamp = (value?: number) => {
    this.setState({
      dateFilterFromTimestamp: value,
      dateFilterFromPreset: value == null ? "beginning" : "custom",
    });
  };

  setDateFilterToTimestamp = (value?: number) => {
    this.setState({
      dateFilterToTimestamp: value,
      dateFilterToPreset: "custom",
    });
  };

  setDateFilterButtonElement = (element: HTMLButtonElement | null) => {
    this.setState({ dateFilterButtonElement: element });
  };

  setFromPresetButtonElement = (element: HTMLButtonElement | null) => {
    this.setState({ fromPresetButtonElement: element });
  };

  setToPresetButtonElement = (element: HTMLButtonElement | null) => {
    this.setState({ toPresetButtonElement: element });
  };

  onDateFilterClose = () => {
    this.setState({ isDateFilterOpen: false });
  };

  onDateFilterToggle = () => {
    this.setState({ isDateFilterOpen: !this.state.isDateFilterOpen });
  };

  onDateFilterFromPresetClose = () => {
    this.setState({ isDateFilterFromPresetOpen: false });
  };

  onDateFilterFromPresetToggle = () => {
    this.setState({
      isDateFilterFromPresetOpen: !this.state.isDateFilterFromPresetOpen,
    });
  };

  onDateFilterToPresetClose = () => {
    this.setState({ isDateFilterToPresetOpen: false });
  };

  onDateFilterToPresetToggle = () => {
    this.setState({
      isDateFilterToPresetOpen: !this.state.isDateFilterToPresetOpen,
    });
  };

  processText = async (text: string) => {
    this.setState({ parseState: "running", parseError: null });
    const trimmedText = text.trim();
    if (!trimmedText) {
      this.setState({
        parseState: "error",
        parseError: "Paste or upload a My Clippings.txt file first.",
        error: "Paste or upload a My Clippings.txt file first.",
        status: "error",
      });
      return;
    }

    this.setState({
      sourceText: text,
      status: "parsing",
      error: null,
      notice: null,
    });

    try {
      const nextParsed = parseKindleClippingsText(trimmedText);
      const filteredParsed = filterKindleClippingsByDateRange({
        parsed: nextParsed,
        fromTimestamp: this.state.dateFilterFromTimestamp,
        toTimestamp: this.state.dateFilterToTimestamp,
      });

      if (filteredParsed.highlights.length === 0) {
        this.setState({
          parsed: null,
          ...getEmptyCompiledResultState(this.inputs.uiCapabilities),
          parseState: "error",
          parseError: "No Kindle clippings were found for this date filter.",
          error: "No Kindle clippings were found for this date filter.",
          status: "error",
        });
        return;
      }

      const plainBooks = getPlainBookMetadata(filteredParsed);
      const plainCompiledState = buildCompiledResultState({
        parsed: filteredParsed,
        books: plainBooks,
        selectedBookKey: filteredParsed.books[0]?.clientBookKey ?? null,
        query: this.state.query,
        imageSupport: this.inputs.imageSupport ?? null,
        uiCapabilities: this.inputs.uiCapabilities,
      });

      this.setState({
        parsed: filteredParsed,
        ...plainCompiledState,
        bookMetadataEnrichmentStatus: "not-requested",
      });

      let compiledStateForStorage = plainCompiledState;
      let bookMetadataEnrichmentStatus: KindleClippingsToolLandingLogicState["bookMetadataEnrichmentStatus"] =
        "not-requested";
      let noticeForStorage: string | null = null;

      if (this.state.shouldEnrich) {
        this.setState({ status: "enriching" });
        try {
          const deps = { ...getDefaultDeps(), ...this.inputs };
          const enrichedBooks = await deps.enrichBooks(filteredParsed);
          compiledStateForStorage = buildCompiledResultState({
            parsed: filteredParsed,
            books: enrichedBooks,
            selectedBookKey:
              this.state.selectedBookKey ??
              filteredParsed.books[0]?.clientBookKey ??
              null,
            query: this.state.query,
            imageSupport: this.inputs.imageSupport ?? null,
            uiCapabilities: this.inputs.uiCapabilities,
          });
          this.setState(compiledStateForStorage);
          bookMetadataEnrichmentStatus = "complete";
        } catch (enrichmentError) {
          // oxlint-disable-next-line architecture/logic-signal -- Rule W: the import that the user started finishes after the page closes, so its enrichment failure is logged
          this.deps.services.logger.warn(
            "Failed to enrich Kindle clipping books",
            { error: enrichmentError },
          );
          noticeForStorage =
            "Parsed locally. Google Books enrichment is unavailable right now.";
          this.setState({
            notice: noticeForStorage,
            ...plainCompiledState,
          });
          compiledStateForStorage = plainCompiledState;
        }
      }

      const deps = { ...getDefaultDeps(), ...this.inputs };
      const successfulParseAt = deps.now().getTime();
      this.setState({
        lastSuccessfulParseAt: successfulParseAt,
        dateFilterFromPresetOptions:
          getDateFilterFromPresetOptions(successfulParseAt),
        status: "success",
        bookMetadataEnrichmentStatus,
      });
      await Promise.allSettled([
        this.executeTask("saveTimestamp", async () => {
          try {
            await this.inputs.persistence?.storeLastSuccessfulParseTime(
              successfulParseAt,
            );
          } catch (error) {
            this.captureError(error, "kindle-clippings:save-timestamp");
            throw error;
          }
        }),
        this.storeLastImportState({
          sourceText: text,
          parsed: filteredParsed,
          ...compiledStateForStorage,
          lastSuccessfulParseAt: successfulParseAt,
          bookMetadataEnrichmentStatus,
          dateFilterFromPresetOptions:
            getDateFilterFromPresetOptions(successfulParseAt),
          status: "success",
          notice: noticeForStorage,
        }),
      ]);
      this.setState({ parseState: "success" });
    } catch (parseError) {
      this.setState({
        parseState: "error",
        parseError:
          parseError instanceof Error
            ? parseError.message
            : "Failed to parse this clipping file.",
        parsed: null,
        ...getEmptyCompiledResultState(this.inputs.uiCapabilities),
        error:
          parseError instanceof Error
            ? parseError.message
            : "Failed to parse this clipping file.",
        status: "error",
      });
    }
  };

  onInputChange = (event: FileInputChangeEvent) => {
    const file = event.target.files?.[0] ?? null;
    event.target.value = "";

    if (!file) {
      return;
    }

    if (
      file.type &&
      file.type !== "text/plain" &&
      !file.name.toLowerCase().endsWith(".txt")
    ) {
      this.setState({
        error: "Choose a plain text My Clippings.txt file.",
        status: "error",
      });
      return;
    }

    this.setState({ filename: file.name });
    this.setState({ readFileState: "running", readFileError: null });
    void file
      .text()
      .then((text) => {
        this.setState({ sourceText: text, readFileState: "success" });
        void this.processText(text);
      })
      .catch((error) => {
        this.setState({
          readFileState: "error",
          readFileError: error instanceof Error ? error.message : String(error),
        });
      });
  };

  onDrop = (event: FileDropEvent) => {
    event.preventDefault();
    const file = event.dataTransfer.files?.[0] ?? null;
    if (!file) {
      return;
    }
    this.setState({ filename: file.name });
    this.setState({ readFileState: "running", readFileError: null });
    void file
      .text()
      .then((text) => {
        this.setState({ sourceText: text, readFileState: "success" });
        void this.processText(text);
      })
      .catch((error) => {
        this.setState({
          readFileState: "error",
          readFileError: error instanceof Error ? error.message : String(error),
        });
      });
  };

  onDragOver = (event: FileDragOverEvent) => {
    event.preventDefault();
  };

  onParseClick = () => {
    void this.processText(this.state.sourceText);
  };

  onEnrichChange = (nextValue: boolean) => {
    this.setState({
      shouldEnrich: nextValue,
      enrichState: nextValue && this.state.parsed ? "running" : "pristine",
      enrichError: null,
    });
    if (this.state.parsed && nextValue) {
      this.setState({ status: "enriching" });
      const deps = { ...getDefaultDeps(), ...this.inputs };
      void deps
        .enrichBooks(this.state.parsed)
        .then((nextBooks) => {
          if (!this.state.parsed) {
            return;
          }
          const compiledState = buildCompiledResultState({
            parsed: this.state.parsed,
            books: nextBooks,
            selectedBookKey: this.state.selectedBookKey,
            query: this.state.query,
            imageSupport: this.inputs.imageSupport ?? null,
            uiCapabilities: this.inputs.uiCapabilities,
          });
          this.setState({
            ...compiledState,
            bookMetadataEnrichmentStatus: "complete",
            enrichState: "success",
            status: "success",
          });
          void this.storeLastImportState({
            ...compiledState,
            bookMetadataEnrichmentStatus: "complete",
            status: "success",
          });
        })
        .catch((enrichmentError) => {
          // oxlint-disable-next-line architecture/logic-signal -- Rule W: the enrichment that the user turned on saves its notice after the page closes, so its failure is logged
          this.deps.services.logger.warn(
            "Failed to enrich Kindle clipping books",
            { error: enrichmentError },
          );
          this.setState({
            enrichState: "error",
            enrichError:
              enrichmentError instanceof Error
                ? enrichmentError.message
                : String(enrichmentError),
            notice:
              "Parsed locally. Google Books enrichment is unavailable right now.",
            status: "success",
          });
          void this.storeLastImportState({
            notice:
              "Parsed locally. Google Books enrichment is unavailable right now.",
            status: "success",
          });
        });
    }
    if (this.state.parsed && !nextValue) {
      const compiledState = buildCompiledResultState({
        parsed: this.state.parsed,
        books: getPlainBookMetadata(this.state.parsed),
        selectedBookKey: this.state.selectedBookKey,
        query: this.state.query,
        imageSupport: this.inputs.imageSupport ?? null,
        uiCapabilities: this.inputs.uiCapabilities,
      });
      this.setState({
        ...compiledState,
        bookMetadataEnrichmentStatus: "not-requested",
      });
      void this.storeLastImportState({
        ...compiledState,
        bookMetadataEnrichmentStatus: "not-requested",
      });
    }
  };

  onDownloadFormatClick = (nextFormat: KindleClippingsOutputFormat) => {
    if (!this.state.canExport) {
      return;
    }
    const text = getKindleClippingsOutput({
      books: this.state.books,
      format: nextFormat,
    });
    const extension = nextFormat === "json" ? "json" : "csv";
    this.inputs.downloadText({
      text,
      filename: `kindle-my-clippings.${extension}`,
      contentType: getKindleClippingsExportContentType(nextFormat),
    });
  };

  onDownloadCsvClick = () => {
    this.onDownloadFormatClick("csv");
  };

  onDownloadJsonClick = () => {
    this.onDownloadFormatClick("json");
  };

  onSaveAndSearchClick = async () => {
    await this.executeTask("saveAndSearch", async () => {
      try {
        const { persistence, persistImportState } = this.inputs;
        if (!persistence || persistImportState === false) {
          throw new Error("Kindle import storage is unavailable.");
        }
        if (!this.state.parsed || !this.state.canExport) {
          throw new Error("There are no Kindle clippings to save.");
        }
        const deps = { ...getDefaultDeps(), ...this.inputs };
        const manualImportStartedAt = deps.now().getTime();
        const previousManualImportStartedAt =
          await persistence.getLastManualImportStartedAt();

        await this.storeLastImportState({
          manualImportStartedAt,
          previousManualImportStartedAt,
        });
        deps.redirectTo(
          `/dashboard?${KINDLE_IMPORT_AUTH_QUERY_PARAM}=${KINDLE_IMPORT_AUTH_QUERY_VALUE}`,
        );
      } catch (error) {
        this.captureError(error, "kindle-clippings:save-and-search");
        throw error;
      }
    });
  };

  onNewClick = () => {
    if (this.state.saveAndSearchState === "running") return;
    this.setState({
      saveAndSearchError: null,
      sourceText: "",
      filename: null,
      status: "pristine",
      error: null,
      notice: null,
      query: "",
      parsed: null,
      ...getEmptyCompiledResultState(this.inputs.uiCapabilities),
    });
    const { persistence, persistImportState } = this.inputs;
    if (persistence && persistImportState !== false) {
      void this.queueImportStateWrite(() =>
        persistence.deleteLastImportState(),
      );
    }
  };
}
