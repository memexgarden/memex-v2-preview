import { parseKindleClippingsText } from "@/features/kindle-clippings/utils/kindle-clippings";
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
import type { KindleClippingsLandingOperationContext } from "./kindle-clippings-landing-state";

const ENRICHMENT_UNAVAILABLE_NOTICE =
  "Parsed locally. Google Books enrichment is unavailable right now.";

/**
 * Parses the clippings text, enriches its books when the user wants it and
 * saves the parse time and the import.
 */
export async function processKindleClippingsText(
  ctx: KindleClippingsLandingOperationContext & {
    now: () => Date;
    deps: { saveParseTime: (successfulParseAt: number) => Promise<void> };
  },
  text: string,
): Promise<void> {
  const { inputs } = ctx;
  ctx.setState({ parseState: "running", parseError: null });
  const trimmedText = text.trim();
  if (!trimmedText) {
    ctx.setState({
      parseState: "error",
      parseError: "Paste or upload a My Clippings.txt file first.",
      error: "Paste or upload a My Clippings.txt file first.",
      status: "error",
    });
    return;
  }

  ctx.setState({
    sourceText: text,
    status: "parsing",
    error: null,
    notice: null,
  });

  try {
    const nextParsed = parseKindleClippingsText(trimmedText);
    const filteredParsed = filterKindleClippingsByDateRange({
      parsed: nextParsed,
      fromTimestamp: ctx.getState().dateFilterFromTimestamp,
      toTimestamp: ctx.getState().dateFilterToTimestamp,
    });

    if (filteredParsed.highlights.length === 0) {
      ctx.setState({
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
      query: ctx.getState().query,
      imageSupport: inputs.imageSupport ?? null,
      uiCapabilities: inputs.uiCapabilities,
    });

    ctx.setState({
      parsed: filteredParsed,
      ...plainCompiledState,
      bookMetadataEnrichmentStatus: "not-requested",
    });

    let compiledStateForStorage = plainCompiledState;
    let bookMetadataEnrichmentStatus: KindleClippingsToolLandingLogicState["bookMetadataEnrichmentStatus"] =
      "not-requested";
    let noticeForStorage: string | null = null;

    if (ctx.getState().shouldEnrich) {
      ctx.setState({ status: "enriching" });
      try {
        const enrichedBooks = await inputs.enrichBooks(filteredParsed);
        compiledStateForStorage = buildCompiledResultState({
          parsed: filteredParsed,
          books: enrichedBooks,
          selectedBookKey:
            ctx.getState().selectedBookKey ??
            filteredParsed.books[0]?.clientBookKey ??
            null,
          query: ctx.getState().query,
          imageSupport: inputs.imageSupport ?? null,
          uiCapabilities: inputs.uiCapabilities,
        });
        ctx.setState(compiledStateForStorage);
        bookMetadataEnrichmentStatus = "complete";
      } catch (enrichmentError) {
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: the import that the user started finishes after the page closes, so its enrichment failure is logged
        ctx.deps.logger.warn("Failed to enrich Kindle clipping books", {
          error: enrichmentError,
        });
        noticeForStorage = ENRICHMENT_UNAVAILABLE_NOTICE;
        ctx.setState({
          notice: noticeForStorage,
          ...plainCompiledState,
        });
        compiledStateForStorage = plainCompiledState;
      }
    }

    const successfulParseAt = ctx.now().getTime();
    ctx.setState({
      lastSuccessfulParseAt: successfulParseAt,
      dateFilterFromPresetOptions:
        getDateFilterFromPresetOptions(successfulParseAt),
      status: "success",
      bookMetadataEnrichmentStatus,
    });
    await Promise.allSettled([
      // oxlint-disable-next-line architecture/logic-signal -- Rule W: the user started this import, so its parse time is saved after the page closes.
      ctx.deps.saveParseTime(successfulParseAt),
      // oxlint-disable-next-line architecture/logic-signal -- Rule W: the user started this import, so it is saved after the page closes.
      ctx.deps.storeLastImportState({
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
    ctx.setState({ parseState: "success" });
  } catch (parseError) {
    const message =
      parseError instanceof Error
        ? parseError.message
        : "Failed to parse this clipping file.";
    ctx.setState({
      parseState: "error",
      parseError: message,
      parsed: null,
      ...getEmptyCompiledResultState(inputs.uiCapabilities),
      error: message,
      status: "error",
    });
  }
}
