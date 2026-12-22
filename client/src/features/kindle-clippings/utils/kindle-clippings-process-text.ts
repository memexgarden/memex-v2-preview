import { parseKindleClippingsText } from "@/features/kindle-clippings";
import type { KindleClippingsToolLandingLogicState } from "../ui/kindle-clippings-tool-landing-types";
import {
  buildCompiledResultState,
  getEmptyCompiledResultState,
  getPlainBookMetadata,
} from "./kindle-clippings-book-view";
import {
  filterKindleClippingsByDateRange,
  getDateFilterFromPresetOptions,
} from "./kindle-clippings-date-filter";
import type { KindleClippingsLandingOperationDeps } from "./kindle-clippings-landing-state";

const ENRICHMENT_UNAVAILABLE_NOTICE =
  "Parsed locally. Google Books enrichment is unavailable right now.";

/**
 * Parses the clippings text, enriches its books when the user wants it and
 * saves the parse time and the import.
 */
export async function processKindleClippingsText(
  deps: KindleClippingsLandingOperationDeps & {
    now: () => Date;
    saveParseTime: (successfulParseAt: number) => Promise<void>;
  },
  text: string,
): Promise<void> {
  const { inputs } = deps;
  deps.setState({ parseState: "running", parseError: null });
  const trimmedText = text.trim();
  if (!trimmedText) {
    deps.setState({
      parseState: "error",
      parseError: "Paste or upload a My Clippings.txt file first.",
      error: "Paste or upload a My Clippings.txt file first.",
      status: "error",
    });
    return;
  }

  deps.setState({
    sourceText: text,
    status: "parsing",
    error: null,
    notice: null,
  });

  try {
    const nextParsed = parseKindleClippingsText(trimmedText);
    const filteredParsed = filterKindleClippingsByDateRange({
      parsed: nextParsed,
      fromTimestamp: deps.getState().dateFilterFromTimestamp,
      toTimestamp: deps.getState().dateFilterToTimestamp,
    });

    if (filteredParsed.highlights.length === 0) {
      deps.setState({
        parsed: null,
        ...getEmptyCompiledResultState(inputs.uiCapabilities),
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
      query: deps.getState().query,
      imageSupport: inputs.imageSupport ?? null,
      uiCapabilities: inputs.uiCapabilities,
    });

    deps.setState({
      parsed: filteredParsed,
      ...plainCompiledState,
      bookMetadataEnrichmentStatus: "not-requested",
    });

    let compiledStateForStorage = plainCompiledState;
    let bookMetadataEnrichmentStatus: KindleClippingsToolLandingLogicState["bookMetadataEnrichmentStatus"] =
      "not-requested";
    let noticeForStorage: string | null = null;

    if (deps.getState().shouldEnrich) {
      deps.setState({ status: "enriching" });
      try {
        const enrichedBooks = await inputs.enrichBooks(filteredParsed);
        compiledStateForStorage = buildCompiledResultState({
          parsed: filteredParsed,
          books: enrichedBooks,
          selectedBookKey:
            deps.getState().selectedBookKey ??
            filteredParsed.books[0]?.clientBookKey ??
            null,
          query: deps.getState().query,
          imageSupport: inputs.imageSupport ?? null,
          uiCapabilities: inputs.uiCapabilities,
        });
        deps.setState(compiledStateForStorage);
        bookMetadataEnrichmentStatus = "complete";
      } catch (enrichmentError) {
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: the import that the user started finishes after the page closes, so its enrichment failure is logged
        deps.logger.warn("Failed to enrich Kindle clipping books", {
          error: enrichmentError,
        });
        noticeForStorage = ENRICHMENT_UNAVAILABLE_NOTICE;
        deps.setState({
          notice: noticeForStorage,
          ...plainCompiledState,
        });
        compiledStateForStorage = plainCompiledState;
      }
    }

    const successfulParseAt = deps.now().getTime();
    deps.setState({
      lastSuccessfulParseAt: successfulParseAt,
      dateFilterFromPresetOptions:
        getDateFilterFromPresetOptions(successfulParseAt),
      status: "success",
      bookMetadataEnrichmentStatus,
    });
    await Promise.allSettled([
      deps.saveParseTime(successfulParseAt),
      deps.storeLastImportState({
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
    deps.setState({ parseState: "success" });
  } catch (parseError) {
    const message =
      parseError instanceof Error
        ? parseError.message
        : "Failed to parse this clipping file.";
    deps.setState({
      parseState: "error",
      parseError: message,
      parsed: null,
      ...getEmptyCompiledResultState(inputs.uiCapabilities),
      error: message,
      status: "error",
    });
  }
}
