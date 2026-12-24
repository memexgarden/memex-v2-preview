import { Effect } from "effect";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import { Logic, type TaskState } from "@app/common/features/core/logic/logic";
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
import { KeyedSavesPlugin } from "@/features/core/logic/keyed-saves-plugin";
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
import { changeKindleClippingsEnrichmentEffect } from "../utils/kindle-clippings-enrichment-toggle";
import {
  buildStoredKindleClippingsImportState,
  getDefaultKindleClippingsLandingInputs,
  getInitialKindleClippingsToolLandingState,
  type KindleClippingsLandingOperationContext,
  type StoreLastImportStateOverrides,
} from "../utils/kindle-clippings-landing-state";
import { processKindleClippingsTextEffect } from "../utils/kindle-clippings-process-text";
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
  KindleClippingsToolLandingLogicState,
  never,
  { saves: KeyedSavesPlugin }
> {
  private inputs: KindleClippingsToolLandingLogicDependencies;
  private importCount = 0;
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
      plugins: {
        saves: ({ services }) => new KeyedSavesPlugin({ services }),
      },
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
    const refreshBooks = (parsed: KindleClippingsParseResult) =>
      this.executeTask("enrichRestored", () =>
        refreshRestoredImportEffect(ctx, { parsed, signal }),
      );
    await this.executeTask("restore", () =>
      persistence && persistImportState !== false
        ? restoreImportEffect(ctx, { persistence, refreshBooks, signal })
        : Effect.void,
    );

    if (this.state.status === "restoring") {
      this.setState({ status: "pristine" });
    }
  }

  private storeLastImportStateEffect = (
    overrides: StoreLastImportStateOverrides = {},
  ): Effect.Effect<void, unknown> =>
    Effect.suspend(() => {
      const { persistence, persistImportState } = this.inputs;
      const state = { ...this.state, ...overrides };
      const parsed = state.parsed;
      if (
        !persistence ||
        persistImportState === false ||
        !parsed ||
        !state.canExport ||
        (state.saveAndSearchState === "running" &&
          overrides.manualImportStartedAt == null)
      ) {
        return Effect.void;
      }
      const { now } = this.getInputsWithDefaults();
      return this.writeImportEffect(() =>
        persistence.saveLastImportState(
          buildStoredKindleClippingsImportState({
            state,
            parsed,
            bookMetadata: getBookMetadataForStorage(state.books),
            savedAt: now().getTime(),
          }),
        ),
      );
    });

  private storeLastImportState(overrides: StoreLastImportStateOverrides): void {
    void this.runImportStep(() =>
      Effect.ignore(this.storeLastImportStateEffect(overrides)),
    );
  }

  /** Steps can overlap. Each one checks that its import is the newest. */
  private runImportStep(work: () => Effect.Effect<void>): Promise<boolean> {
    this.importCount += 1;
    return this.plugins.saves.save(`import-step-${this.importCount}`, work);
  }

  private writeImportEffect(
    write: () => Promise<void>,
  ): Effect.Effect<void, unknown> {
    return this.writeEffect({
      key: "import-state",
      write,
      showProgress: (persistImportState, persistImportError) =>
        this.setState({ persistImportState, persistImportError }),
      context: "kindle-clippings:write-import-state",
    });
  }

  /**
   * Writes with one key run in the order of the calls. The plugin skips the
   * writes that wait for a failed one, and that would lose the newest state.
   * So a failure goes to the caller and not to the plugin.
   */
  private writeEffect(options: {
    key: string;
    write: () => Promise<void>;
    showProgress: (state: TaskState, error: string | null) => void;
    context: string;
  }): Effect.Effect<void, unknown> {
    const { key, write, showProgress, context } = options;
    return Effect.suspend(() => {
      let failure: { error: unknown } | undefined;
      const work = () =>
        Effect.suspend(() => {
          showProgress("running", null);
          return Effect.tryPromise({ try: write, catch: (error) => error });
        }).pipe(
          Effect.match({
            onSuccess: () => showProgress("success", null),
            onFailure: (error) => {
              failure = { error };
              showProgress(
                "error",
                error instanceof Error ? error.message : String(error),
              );
              this.captureError(error, context);
            },
          }),
        );
      return Effect.promise(() => this.plugins.saves.save(key, work)).pipe(
        Effect.flatMap(() =>
          failure ? Effect.fail(failure.error) : Effect.void,
        ),
      );
    });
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
      deps: {
        logger: this.deps.services.logger,
        storeLastImportState: this.storeLastImportStateEffect,
      },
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

  processText = async (text: string) => {
    await this.runImportStep(() => this.processTextEffect(text));
  };

  private processTextEffect(text: string): Effect.Effect<void> {
    const inputs = this.getInputsWithDefaults();
    const context = this.getOperationContext();
    return processKindleClippingsTextEffect(
      {
        ...context,
        now: () => inputs.now(),
        deps: {
          ...context.deps,
          saveParseTime: (successfulParseAt) =>
            this.writeEffect({
              key: "parse-time",
              write: async () =>
                inputs.persistence?.storeLastSuccessfulParseTime(
                  successfulParseAt,
                ),
              showProgress: (saveTimestampState, saveTimestampError) =>
                this.setState({ saveTimestampState, saveTimestampError }),
              context: "kindle-clippings:save-timestamp",
            }),
        },
      },
      text,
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
    void this.runImportStep(() => this.readClippingsFileEffect(file));
  }

  private readClippingsFileEffect(file: File): Effect.Effect<void> {
    return Effect.tryPromise({
      try: () => file.text(),
      catch: (error) =>
        error instanceof Error ? error.message : String(error),
    }).pipe(
      Effect.matchEffect({
        onSuccess: (text) => {
          if (this.chosenFile !== file) return Effect.void;
          this.setState({ sourceText: text, readFileState: "success" });
          return this.processTextEffect(text);
        },
        onFailure: (readFileError) =>
          Effect.sync(() => {
            if (this.chosenFile !== file) return;
            this.setState({ readFileState: "error", readFileError });
          }),
      }),
    );
  }

  onDragOver = (event: FileDragOverEvent) => {
    event.preventDefault();
  };

  onParseClick = () => {
    void this.processText(this.state.sourceText);
  };

  onEnrichChange = (nextValue: boolean) => {
    const ctx = this.getOperationContext();
    void this.runImportStep(() =>
      changeKindleClippingsEnrichmentEffect(ctx, nextValue),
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
      saveAndSearchEffect({
        inputs,
        signal,
        getState: () => this.state,
        storeLastImportState: this.storeLastImportStateEffect,
        openDashboard: () =>
          inputs.redirectTo(
            `/dashboard?${KINDLE_IMPORT_AUTH_QUERY_PARAM}=${KINDLE_IMPORT_AUTH_QUERY_VALUE}`,
          ),
        reportError: (error) =>
          this.captureError(error, "kindle-clippings:save-and-search"),
      }),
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
      const remove = this.writeImportEffect(() =>
        persistence.deleteLastImportState(),
      );
      void this.runImportStep(() => Effect.ignore(remove));
    }
  };
}
