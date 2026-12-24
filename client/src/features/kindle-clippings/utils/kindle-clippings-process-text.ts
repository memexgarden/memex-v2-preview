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
};

export type ProcessedImport = StoreLastImportStateOverrides & {
  lastSuccessfulParseAt: number;
};

type CompiledResult = {
  books: ReturnType<typeof buildCompiledResultState>;
  enrichmentStatus: KindleClippingsToolLandingLogicState["bookMetadataEnrichmentStatus"];
  notice: string | null;
};

function parseText(
  ctx: ProcessContext,
  text: string,
): KindleClippingsParseResult {
  const parsed = filterKindleClippingsByDateRange({
    parsed: parseKindleClippingsText(text),
    fromTimestamp: ctx.getState().dateFilterFromTimestamp,
    toTimestamp: ctx.getState().dateFilterToTimestamp,
  });
  if (parsed.highlights.length === 0) {
    throw new Error("No Kindle clippings were found for this date filter.");
  }
  return parsed;
}

/** A failed enrichment keeps the plain books. */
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

/**
 * Gives `save` the import. Finishes also after the page closes. A newer import
 * or a new start replaces it, and then there is nothing to save.
 */
export function processKindleClippingsTextEffect(
  ctx: ProcessContext,
  options: {
    text: string;
    save: (processed: ProcessedImport) => Effect.Effect<void, unknown>;
  },
): Effect.Effect<void, unknown> {
  const { inputs } = ctx;
  const { text, save } = options;
  const importEffect = Effect.gen(function* () {
    ctx.setState({
      sourceText: text,
      status: "parsing",
      error: null,
      notice: null,
    });
    const parsed = yield* Effect.try({
      try: () => parseText(ctx, text.trim()),
      catch: (error) => error,
    });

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
    return {
      sourceText: text,
      parsed,
      ...result.books,
      lastSuccessfulParseAt: successfulParseAt,
      bookMetadataEnrichmentStatus: result.enrichmentStatus,
      dateFilterFromPresetOptions,
      status: "success" as const,
      notice: result.notice,
    };
  }).pipe(
    Effect.tapError((error) =>
      Effect.sync(() =>
        ctx.setState({
          parsed: null,
          ...getEmptyCompiledResultState(inputs.uiCapabilities),
          error:
            error instanceof Error
              ? error.message
              : "Failed to parse this clipping file.",
          status: "error",
        }),
      ),
    ),
    // A failed save keeps the import on the page.
    Effect.flatMap((processed) => (processed ? save(processed) : Effect.void)),
  );
  return Effect.suspend(() => {
    if (text.trim()) return importEffect;
    const error = "Paste or upload a My Clippings.txt file first.";
    ctx.setState({ error, status: "error" });
    return Effect.fail(new Error(error));
  }).pipe(Effect.uninterruptible);
}
