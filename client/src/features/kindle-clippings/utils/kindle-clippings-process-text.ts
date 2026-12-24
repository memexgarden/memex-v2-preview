import { Effect } from "effect";
import type { KindleClippingsParseResult } from "@app/common/features/kindle-clippings/types";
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
import {
  ENRICHMENT_UNAVAILABLE_NOTICE,
  logEnrichmentFailure,
  type KindleClippingsLandingOperationContext,
  type StoreLastImportStateOverrides,
} from "./kindle-clippings-landing-state";

type ProcessContext = KindleClippingsLandingOperationContext & {
  now: () => Date;
  deps: { saveParseTime: (successfulParseAt: number) => Promise<void> };
};

type CompiledResult = {
  books: ReturnType<typeof buildCompiledResultState>;
  enrichmentStatus: KindleClippingsToolLandingLogicState["bookMetadataEnrichmentStatus"];
  notice: string | null;
};

/** Returns the filtered clippings, or null after it showed why there are none. */
function parseText(
  ctx: ProcessContext,
  text: string,
): KindleClippingsParseResult | null {
  const { inputs } = ctx;
  const parsed = filterKindleClippingsByDateRange({
    parsed: parseKindleClippingsText(text),
    fromTimestamp: ctx.getState().dateFilterFromTimestamp,
    toTimestamp: ctx.getState().dateFilterToTimestamp,
  });
  if (parsed.highlights.length > 0) return parsed;
  ctx.setState({
    parsed: null,
    ...getEmptyCompiledResultState(inputs.uiCapabilities),
    parseState: "error",
    parseError: "No Kindle clippings were found for this date filter.",
    error: "No Kindle clippings were found for this date filter.",
    status: "error",
  });
  return null;
}

/** Enriches the books. A failed enrichment keeps the plain books. */
function enrichBooksEffect(
  ctx: ProcessContext,
  parsed: KindleClippingsParseResult,
  plain: CompiledResult,
): Effect.Effect<CompiledResult> {
  const { inputs } = ctx;
  return Effect.gen(function* () {
    const metadata = yield* Effect.tryPromise({
      try: () => inputs.enrichBooks(parsed),
      catch: (error) => error,
    });
    const books = yield* Effect.try({
      try: () =>
        buildCompiledResultState({
          parsed,
          books: metadata,
          selectedBookKey:
            ctx.getState().selectedBookKey ??
            parsed.books[0]?.clientBookKey ??
            null,
          query: ctx.getState().query,
          imageSupport: inputs.imageSupport ?? null,
          uiCapabilities: inputs.uiCapabilities,
        }),
      catch: (error) => error,
    });
    return { books, enrichmentStatus: "complete" as const, notice: null };
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        logEnrichmentFailure(ctx, error);
        return { ...plain, notice: ENRICHMENT_UNAVAILABLE_NOTICE };
      }),
    ),
  );
}

/** Each save shows and reports its own failure. */
function saveProcessedImportEffect(
  ctx: ProcessContext,
  processed: StoreLastImportStateOverrides & { lastSuccessfulParseAt: number },
): Effect.Effect<void> {
  return Effect.all(
    [
      Effect.tryPromise(() =>
        ctx.deps.saveParseTime(processed.lastSuccessfulParseAt),
      ),
      Effect.tryPromise(() => ctx.deps.storeLastImportState(processed)),
    ].map((save) => Effect.ignore(save)),
    { concurrency: "unbounded", discard: true },
  );
}

/**
 * Parses the clippings text, enriches its books when the user wants it and
 * saves the parse time and the import. It finishes also after the page closes.
 * A newer import or a new start replaces it, and then it saves nothing.
 */
export function processKindleClippingsTextEffect(
  ctx: ProcessContext,
  text: string,
): Effect.Effect<void> {
  const { inputs } = ctx;
  return Effect.gen(function* () {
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
    const parsed = yield* Effect.try({
      try: () => parseText(ctx, trimmedText),
      catch: (error) => error,
    });
    if (!parsed) return;

    const plain: CompiledResult = {
      books: buildCompiledResultState({
        parsed,
        books: getPlainBookMetadata(parsed),
        selectedBookKey: parsed.books[0]?.clientBookKey ?? null,
        query: ctx.getState().query,
        imageSupport: inputs.imageSupport ?? null,
        uiCapabilities: inputs.uiCapabilities,
      }),
      enrichmentStatus: "not-requested",
      notice: null,
    };
    ctx.setState({
      parsed,
      ...plain.books,
      bookMetadataEnrichmentStatus: "not-requested",
    });

    let result = plain;
    if (ctx.getState().shouldEnrich) {
      ctx.setState({ status: "enriching" });
      const enriched = yield* enrichBooksEffect(ctx, parsed, plain);
      if (ctx.getState().parsed !== parsed) return;
      // The user can turn the enrichment off during the wait.
      if (ctx.getState().shouldEnrich) {
        result = enriched;
        ctx.setState({ ...result.books, notice: result.notice });
      }
    }

    const successfulParseAt = ctx.now().getTime();
    const dateFilterFromPresetOptions =
      getDateFilterFromPresetOptions(successfulParseAt);
    ctx.setState({
      lastSuccessfulParseAt: successfulParseAt,
      dateFilterFromPresetOptions,
      status: "success",
      bookMetadataEnrichmentStatus: result.enrichmentStatus,
    });
    yield* saveProcessedImportEffect(ctx, {
      sourceText: text,
      parsed,
      ...result.books,
      lastSuccessfulParseAt: successfulParseAt,
      bookMetadataEnrichmentStatus: result.enrichmentStatus,
      dateFilterFromPresetOptions,
      status: "success",
      notice: result.notice,
    });
    if (ctx.getState().parsed === parsed) {
      ctx.setState({ parseState: "success" });
    }
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        const message =
          error instanceof Error
            ? error.message
            : "Failed to parse this clipping file.";
        ctx.setState({
          parseState: "error",
          parseError: message,
          parsed: null,
          ...getEmptyCompiledResultState(inputs.uiCapabilities),
          error: message,
          status: "error",
        });
      }),
    ),
    Effect.uninterruptible,
  );
}
