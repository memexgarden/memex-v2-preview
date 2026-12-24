import type { Effect } from "effect";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import type {
  KindleClippingBookMetadata,
  KindleClippingsParseResult,
} from "@app/common/features/kindle-clippings/types";
import type { StoredKindleClippingsImportState } from "../storage/types";
import type {
  KindleClippingsToolLandingLogicDependencies,
  KindleClippingsToolLandingLogicState,
} from "../ui/kindle-clippings-tool-landing-types";
import {
  buildCompiledResultState,
  getEmptyCompiledResultState,
  getPlainBookMetadata,
} from "./kindle-clippings-book-view";
import {
  getDateFilterFromPresetOptions,
  getDateFilterToPresetOptions,
  getEndOfTodayTimestamp,
} from "./kindle-clippings-date-filter";

export type StoreLastImportStateOverrides =
  Partial<KindleClippingsToolLandingLogicState> & {
    manualImportStartedAt?: number;
    previousManualImportStartedAt?: number | null;
  };

/** What the operations of the tool landing Logic get from it. */
export type KindleClippingsLandingOperationContext = {
  getState: () => KindleClippingsToolLandingLogicState;
  setState: (update: Partial<KindleClippingsToolLandingLogicState>) => void;
  inputs: Pick<
    KindleClippingsToolLandingLogicDependencies,
    "uiCapabilities" | "imageSupport"
  > &
    Required<Pick<KindleClippingsToolLandingLogicDependencies, "enrichBooks">>;
  deps: {
    logger: Pick<LoggerServiceInterface, "warn">;
    storeLastImportState: (
      overrides: StoreLastImportStateOverrides,
    ) => Effect.Effect<void, unknown>;
  };
};

export const ENRICHMENT_UNAVAILABLE_NOTICE =
  "Parsed locally. Google Books enrichment is unavailable right now.";

export function logEnrichmentFailure(
  ctx: Pick<KindleClippingsLandingOperationContext, "deps">,
  error: unknown,
): void {
  ctx.deps.logger.warn("Failed to enrich Kindle clipping books", { error });
}

/** The inputs that the tool landing Logic uses when its owner gives none. */
export function getDefaultKindleClippingsLandingInputs(): Required<
  Pick<
    KindleClippingsToolLandingLogicDependencies,
    "enrichBooks" | "now" | "redirectTo"
  >
> {
  return {
    enrichBooks: async (parsed) => getPlainBookMetadata(parsed),
    now: () => new Date(),
    redirectTo: (url: string) => window.location.assign(url),
  };
}

export function getInitialKindleClippingsToolLandingState(input: {
  uiCapabilities: KindleClippingsToolLandingLogicDependencies["uiCapabilities"];
  now: Date;
  shouldRestoreImportState: boolean;
}): KindleClippingsToolLandingLogicState {
  return {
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
    dateFilterToTimestamp: getEndOfTodayTimestamp(input.now),
    isDateFilterOpen: false,
    isDateFilterFromPresetOpen: false,
    isDateFilterToPresetOpen: false,
    dateFilterButtonElement: null,
    fromPresetButtonElement: null,
    toPresetButtonElement: null,
    lastSuccessfulParseAt: null,
    status: input.shouldRestoreImportState ? "restoring" : "pristine",
    error: null,
    notice: null,
    query: "",
    parsed: null,
    bookMetadataEnrichmentStatus: "not-requested",
    ...getEmptyCompiledResultState(input.uiCapabilities),
  };
}

/** The state that shows a stored import again. */
export function getRestoredKindleClippingsToolLandingState(input: {
  storedImportState: StoredKindleClippingsImportState;
  inputs: Pick<
    KindleClippingsToolLandingLogicDependencies,
    "uiCapabilities" | "imageSupport"
  >;
}): Partial<KindleClippingsToolLandingLogicState> {
  const { storedImportState } = input;
  const lastSuccessfulParseAt = storedImportState.lastSuccessfulParseAt;
  return {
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
      imageSupport: input.inputs.imageSupport ?? null,
      uiCapabilities: input.inputs.uiCapabilities,
    }),
  };
}

/** The record that the persistence keeps for the last import. */
export function buildStoredKindleClippingsImportState(input: {
  state: KindleClippingsToolLandingLogicState & StoreLastImportStateOverrides;
  parsed: KindleClippingsParseResult;
  bookMetadata: KindleClippingBookMetadata[];
  savedAt: number;
}): Omit<StoredKindleClippingsImportState, "id"> {
  const { state } = input;
  return {
    savedAt: input.savedAt,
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
    parsed: input.parsed,
    bookMetadata: input.bookMetadata,
    bookMetadataEnrichmentStatus: state.bookMetadataEnrichmentStatus,
    selectedBookKey: state.selectedBookKey,
    query: state.query,
    notice: state.notice,
  };
}
