import { Effect, Semaphore } from "effect";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import { Logic } from "@app/common/features/core/logic/logic";
import type {
  FileDragOverEvent,
  FileDropEvent,
  FileInputChangeEvent,
  KindleClippingsToolLandingLogicDependencies,
  KindleClippingsToolLandingLogicState,
} from "./kindle-clippings-tool-landing-types";
import type {
  KindleClippingBookCandidate,
  KindleClippingBookMetadata,
  KindleClippingsBookExport,
  KindleClippingsOutputFormat,
  KindleClippingsParseResult,
} from "@app/common/features/kindle-clippings/types";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import {
  KINDLE_IMPORT_AUTH_QUERY_PARAM,
  KINDLE_IMPORT_AUTH_QUERY_VALUE,
} from "@/features/kindle-import/types";
import {
  getEmptyCompiledResultState,
  getKindleClippingsExportContentType,
  getKindleClippingsOutput,
  getSelectedBookView,
} from "../utils/kindle-clippings-book-view";
import {
  getBookLookupKey,
  getUniqueBookLookupCandidates,
  toCandidateMetadata,
} from "../utils/kindle-clippings-book-lookup";
import {
  getDateFilterFromPresetUpdate,
  getDateFilterToPresetUpdate,
} from "../utils/kindle-clippings-date-filter";
import {
  enrichParsedImportEffect,
  showPlainBooks,
} from "../utils/kindle-clippings-enrichment-toggle";
import {
  buildStoredKindleClippingsImportState,
  getDefaultKindleClippingsLandingInputs,
  getInitialKindleClippingsToolLandingState,
  type KindleClippingsLandingOperationContext,
  type StoreLastImportStateOverrides,
} from "../utils/kindle-clippings-landing-state";
import {
  processKindleClippingsTextEffect,
  type ProcessedImport,
} from "../utils/kindle-clippings-process-text";
import {
  loadParseTimeEffect,
  refreshRestoredImportEffect,
  restoreImportEffect,
} from "../utils/kindle-clippings-restore-import";
import { saveAndSearchEffect } from "../utils/kindle-clippings-save-and-search";

export type {
  KindleClippingsDateFilterFromPreset,
  KindleClippingsDateFilterToPreset,
} from "@/features/kindle-clippings/storage/types";
export { createKindleClippingsToolLandingLogicDependencies } from "./kindle-clippings-tool-landing-dependencies";
export type {
  KindleClippingCardEntity,
  KindleClippingsDatePresetOption,
  KindleClippingsToolLandingLogicDependencies,
  KindleClippingsToolLandingLogicState,
  KindleResultEntities,
} from "./kindle-clippings-tool-landing-types";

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
  private readonly writeLock = Semaphore.makeUnsafe(1);
  private chosenFile: File | null = null;

  constructor(deps: KindleClippingsToolLandingLogicDeps) {
    const props = deps.initialInputs;
    const now = props.now?.() ?? new Date();
    const shouldRestoreImportState =
      props.persistence != null && props.persistImportState !== false;

    super({
      deps,

      initialState: getInitialKindleClippingsToolLandingState({
        uiCapabilities: props.uiCapabilities,
        now,
        shouldRestoreImportState,
      }),
    });
    this.inputs = props;
  }

  protected async onInitialize(): Promise<void> {
    const signal = this.signal;
    const { persistence, persistImportState } = this.inputs;
    const ctx = this.getOperationContext();
    await this.executeTask("loadTimestamp", () =>
      persistence
        ? loadParseTimeEffect(ctx, { persistence, signal })
        : Effect.void,
    );
    if (signal.aborted) return;
    const stale: { parsed?: KindleClippingsParseResult } = {};
    await this.executeTask("restore", () =>
      persistence && persistImportState !== false
        ? restoreImportEffect(ctx, {
            persistence,
            onStaleBooks: (parsed) => {
              stale.parsed = parsed;
            },
            signal,
          })
        : Effect.void,
    );
    if (signal.aborted) return;
    const { parsed } = stale;
    if (parsed) {
      await this.executeTask("enrichRestored", () =>
        refreshRestoredImportEffect(ctx, {
          parsed,
          save: this.saveImport,
          signal,
        }),
      );
    }

    if (this.state.status === "restoring") {
      this.setState({ status: "pristine" });
    }
  }

  /**
   * A new run replaces a running one. The older run of a parse then finds that
   * its import is not the newest. An older save still finishes.
   */
  private replaceTask(
    name: "parse" | "enrich" | "persistImport" | "saveTimestamp",
    task: () => Effect.Effect<void, unknown>,
  ): Promise<void> {
    this.setState({ [`${name}State`]: "pristine" });
    return this.executeTask(name, task);
  }

  private storeLastImportState(overrides: StoreLastImportStateOverrides): void {
    const write = this.getChangeWrite(overrides);
    if (write) void this.replaceTask("persistImport", () => write);
  }

  /**
   * A save inside another task is a task of its own, so its failure does not
   * end the import. A closed page starts no task.
   */
  private runSave(
    name: "persistImport" | "saveTimestamp",
    write: Effect.Effect<void, unknown>,
  ): Effect.Effect<void, unknown> {
    return Effect.suspend(() =>
      this.signal.aborted
        ? write
        : Effect.promise(() => this.replaceTask(name, () => write)),
    );
  }

  private saveImport = (
    overrides: StoreLastImportStateOverrides,
  ): Effect.Effect<void, unknown> =>
    Effect.suspend(() => {
      const write = this.getChangeWrite(overrides);
      return write ? this.runSave("persistImport", write) : Effect.void;
    });

  /** Both saves join the queue together, before the next action of the user. */
  private saveProcessedImport = (
    processed: ProcessedImport,
  ): Effect.Effect<void, unknown> =>
    Effect.all(
      [
        this.runSave(
          "saveTimestamp",
          this.queueWrite({
            write: Effect.tryPromise({
              try: async () =>
                this.inputs.persistence?.storeLastSuccessfulParseTime(
                  processed.lastSuccessfulParseAt,
                ),
              catch: (error) => error,
            }),
            context: "kindle-clippings:save-timestamp",
          }),
        ),
        this.saveImport(processed),
      ],
      { concurrency: "unbounded", discard: true },
    );

  /** Save and search stores the import itself. */
  private getChangeWrite(
    overrides: StoreLastImportStateOverrides,
  ): Effect.Effect<void, unknown> | null {
    if (this.state.saveAndSearchState === "running") return null;
    const write = this.getImportWrite(overrides);
    return write && this.queueImportWrite(write);
  }

  private getImportWrite(
    overrides: StoreLastImportStateOverrides,
  ): Effect.Effect<void, unknown> | null {
    const { persistence, persistImportState } = this.inputs;
    const state = { ...this.state, ...overrides };
    const { parsed } = state;
    if (
      !persistence ||
      persistImportState === false ||
      !parsed ||
      !state.canExport
    ) {
      return null;
    }
    const { now } = this.getInputsWithDefaults();
    return Effect.tryPromise({
      try: () =>
        persistence.saveLastImportState(
          buildStoredKindleClippingsImportState({
            state,
            parsed,
            bookMetadata: getBookMetadataForStorage(state.books),
            savedAt: now().getTime(),
          }),
        ),
      catch: (error) => error,
    });
  }

  private queueImportWrite(
    write: Effect.Effect<void, unknown>,
  ): Effect.Effect<void, unknown> {
    return this.queueWrite({
      write,
      context: "kindle-clippings:write-import-state",
    });
  }

  /** Reports the failure of a write that can wait for other writes. */
  private queueWrite(options: {
    write: Effect.Effect<void, unknown>;
    context: string;
  }): Effect.Effect<void, unknown> {
    const { write, context } = options;
    return this.runInOrder(
      write.pipe(
        Effect.tapError((error) =>
          Effect.sync(() => this.captureError(error, context)),
        ),
      ),
    );
  }

  /**
   * The writes run in the order of the actions, also after a failed write and
   * after the page closes.
   */
  private runInOrder(
    write: Effect.Effect<void, unknown>,
  ): Effect.Effect<void, unknown> {
    return this.writeLock.withPermit(write).pipe(Effect.uninterruptible);
  }

  private captureError(error: unknown, context: string): void {
    this.deps.bgModules?.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: { context, errorClass: "yellow" },
    });
  }

  private getInputsWithDefaults() {
    return { ...getDefaultKindleClippingsLandingInputs(), ...this.inputs };
  }

  private getOperationContext(): KindleClippingsLandingOperationContext {
    return {
      getState: () => this.state,
      setState: (update) => this.setState(update),
      inputs: this.getInputsWithDefaults(),
      deps: { logger: this.deps.services.logger },
    };
  }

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
    this.storeLastImportState({ format });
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
    this.storeLastImportState({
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
    this.storeLastImportState(selectedBookView);
  };

  setDateFilterFromPreset = (value: string) => {
    this.setState(
      getDateFilterFromPresetUpdate({
        value,
        lastSuccessfulParseAt: this.state.lastSuccessfulParseAt,
      }),
    );
  };

  setDateFilterToPreset = (value: string) => {
    this.setState(
      getDateFilterToPresetUpdate({
        value,
        now: this.inputs.now?.() ?? new Date(),
      }),
    );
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

  processText = (text: string): Promise<void> => {
    this.chosenFile = null;
    if (this.state.readFileState === "running") {
      this.setState({ readFileState: "pristine" });
    }
    return this.replaceTask("parse", () => this.processTextEffect(text));
  };

  private processTextEffect(text: string): Effect.Effect<void, unknown> {
    const { now } = this.getInputsWithDefaults();
    return processKindleClippingsTextEffect(
      { ...this.getOperationContext(), now },
      { text, save: this.saveProcessedImport },
    );
  }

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

    this.readClippingsFile(file);
  };

  onDrop = (event: FileDropEvent) => {
    event.preventDefault();
    const file = event.dataTransfer.files?.[0] ?? null;
    if (!file) {
      return;
    }
    this.readClippingsFile(file);
  };

  private readClippingsFile(file: File): void {
    this.chosenFile = file;
    this.setState({
      filename: file.name,
      readFileState: "running",
      readFileError: null,
    });
    void this.replaceTask("parse", () => this.importFileEffect(file));
  }

  /** Finishes also after the page closes. The file that came last wins. */
  private importFileEffect(file: File): Effect.Effect<void, unknown> {
    const isChosen = () => this.chosenFile === file;
    return Effect.tryPromise({
      try: () => file.text(),
      catch: (error) => error,
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          if (!isChosen()) return;
          this.setState({
            readFileState: "error",
            readFileError: error instanceof Error ? error.message : `${error}`,
          });
        }),
      ),
      Effect.flatMap((text) => {
        if (!isChosen()) return Effect.void;
        this.setState({ sourceText: text, readFileState: "success" });
        return this.processTextEffect(text);
      }),
      Effect.uninterruptible,
    );
  }

  onDragOver = (event: FileDragOverEvent) => {
    event.preventDefault();
  };

  onParseClick = () => {
    void this.processText(this.state.sourceText);
  };

  onEnrichChange = (shouldEnrich: boolean) => {
    const ctx = this.getOperationContext();
    const { parsed } = this.state;
    this.setState({ shouldEnrich, enrichState: "pristine", enrichError: null });
    if (!parsed) return;
    if (!shouldEnrich) {
      this.storeLastImportState(showPlainBooks(ctx, parsed));
      return;
    }
    void this.replaceTask("enrich", () =>
      enrichParsedImportEffect(ctx, { parsed, save: this.saveImport }),
    );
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
    const inputs = this.getInputsWithDefaults();
    const signal = this.signal;
    await this.executeTask("saveAndSearch", () =>
      this.runInOrder(
        saveAndSearchEffect({
          inputs,
          signal,
          getState: () => this.state,
          saveImport: (startTimes) =>
            this.getImportWrite(startTimes) ?? Effect.void,
          openDashboard: () =>
            inputs.redirectTo(
              `/dashboard?${KINDLE_IMPORT_AUTH_QUERY_PARAM}=${KINDLE_IMPORT_AUTH_QUERY_VALUE}`,
            ),
          reportError: (error) =>
            this.captureError(error, "kindle-clippings:save-and-search"),
        }),
      ),
    );
  };

  onNewClick = () => {
    if (this.state.saveAndSearchState === "running") return;
    this.chosenFile = null;
    this.setState({
      saveAndSearchError: null,
      parseState: "pristine",
      parseError: null,
      readFileState: "pristine",
      readFileError: null,
      enrichState: "pristine",
      enrichError: null,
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
      void this.replaceTask("persistImport", () =>
        this.queueImportWrite(
          Effect.tryPromise({
            try: () => persistence.deleteLastImportState(),
            catch: (error) => error,
          }),
        ),
      );
    }
  };
}
