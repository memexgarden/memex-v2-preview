import { Effect } from "effect";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import { Logic } from "@app/common/features/core/logic/logic";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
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
import type { StoredKindleClippingsImportState } from "@/features/kindle-clippings/storage/types";
import {
  buildCompiledResultState,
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
  getDateFilterFromPresetOptions,
  getDateFilterFromPresetUpdate,
  getDateFilterToPresetUpdate,
} from "../utils/kindle-clippings-date-filter";
import { changeKindleClippingsEnrichment } from "../utils/kindle-clippings-enrichment-toggle";
import {
  buildStoredKindleClippingsImportState,
  getDefaultKindleClippingsLandingInputs,
  getInitialKindleClippingsToolLandingState,
  getRestoredKindleClippingsToolLandingState,
  type KindleClippingsLandingOperationContext,
  type StoreLastImportStateOverrides,
} from "../utils/kindle-clippings-landing-state";
import { processKindleClippingsTextEffect } from "../utils/kindle-clippings-process-text";
import {
  canRestoreImportState,
  shouldRefreshRestoredImportState,
} from "../utils/kindle-clippings-restore-checks";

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
  private lastImportStateSave: Promise<void> = Promise.resolve();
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
    const persistence = this.inputs.persistence;

    // oxlint-disable-next-line stack/effect-factory -- this refactor only added a signal check to an existing Promise operation. Follow-up: memex-ey6t.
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
    // oxlint-disable-next-line stack/effect-factory -- this refactor only added a signal check to an existing Promise operation. Follow-up: memex-ey6t.
    await this.executeTask("restore", async () => {
      try {
        const storedImportState =
          persistence && this.inputs.persistImportState !== false
            ? await persistence.getLastImportState()
            : null;
        if (this.signal.aborted) return;
        if (canRestoreImportState(storedImportState)) {
          this.setState(
            getRestoredKindleClippingsToolLandingState({
              storedImportState,
              inputs: this.inputs,
            }),
          );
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

    const deps = this.getInputsWithDefaults();
    return this.queueImportStateWrite(async () => {
      await persistence.saveLastImportState(
        buildStoredKindleClippingsImportState({
          state,
          parsed,
          bookMetadata: getBookMetadataForStorage(state.books),
          savedAt: deps.now().getTime(),
        }),
      );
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
        storeLastImportState: this.storeLastImportState,
      },
    };
  }

  private refreshRestoredImportStateMetadata = async (
    storedImportState: StoredKindleClippingsImportState,
  ): Promise<void> => {
    const signal = this.signal;
    // oxlint-disable-next-line stack/effect-factory -- this refactor only added a signal check to an existing Promise operation. Follow-up: memex-ey6t.
    await this.executeTask("enrichRestored", async () => {
      this.setState({ status: "enriching" });
      try {
        const deps = this.getInputsWithDefaults();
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
        // A restart takes this state change, so it ends the enriching status.
        this.setState({ status: "success" });
        if (signal.aborted) return;
        this.deps.services.logger.warn(
          "Failed to refresh restored Kindle clipping book metadata",
          { error: enrichmentError },
        );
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
    const inputs = this.getInputsWithDefaults();
    const context = this.getOperationContext();
    const effect = processKindleClippingsTextEffect(
      {
        ...context,
        now: () => inputs.now(),
        deps: {
          ...context.deps,
          saveParseTime: (successfulParseAt) =>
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
        },
      },
      text,
    );
    await runBoundaryEffect(effect);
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
    void runBoundaryEffect(this.readClippingsFileEffect(file));
  }

  private readClippingsFileEffect(file: File): Effect.Effect<void> {
    return Effect.tryPromise({
      try: () => file.text(),
      catch: (error) =>
        error instanceof Error ? error.message : String(error),
    }).pipe(
      Effect.match({
        onSuccess: (text) => {
          if (this.chosenFile !== file) return;
          this.setState({ sourceText: text, readFileState: "success" });
          void this.processText(text);
        },
        onFailure: (readFileError) => {
          if (this.chosenFile !== file) return;
          this.setState({ readFileState: "error", readFileError });
        },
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
    changeKindleClippingsEnrichment(this.getOperationContext(), nextValue);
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
    // oxlint-disable-next-line stack/effect-factory -- this refactor only changed the defaults call to getInputsWithDefaults(). Follow-up: memex-ey6t.
    await this.executeTask("saveAndSearch", async () => {
      try {
        const { persistence, persistImportState } = this.inputs;
        if (!persistence || persistImportState === false) {
          throw new Error("Kindle import storage is unavailable.");
        }
        if (!this.state.parsed || !this.state.canExport) {
          throw new Error("There are no Kindle clippings to save.");
        }
        const deps = this.getInputsWithDefaults();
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
      void this.queueImportStateWrite(() =>
        persistence.deleteLastImportState(),
      );
    }
  };
}
