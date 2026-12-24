import { Effect } from "effect";
import type { KindleClippingsParseResult } from "@app/common/features/kindle-clippings/types";
import {
  buildCompiledResultState,
  getPlainBookMetadata,
} from "./kindle-clippings-book-view";
import {
  ENRICHMENT_UNAVAILABLE_NOTICE,
  logEnrichmentFailure,
  type KindleClippingsLandingOperationContext,
  type StoreLastImportStateOverrides,
} from "./kindle-clippings-landing-state";

/** Shows the books without the found metadata. Returns the changes to save. */
export function showPlainBooks(
  ctx: KindleClippingsLandingOperationContext,
  parsed: KindleClippingsParseResult,
): StoreLastImportStateOverrides {
  const { inputs } = ctx;
  const { selectedBookKey, query, status } = ctx.getState();
  const plain = {
    ...buildCompiledResultState({
      parsed,
      books: getPlainBookMetadata(parsed),
      selectedBookKey,
      query,
      imageSupport: inputs.imageSupport ?? null,
      uiCapabilities: inputs.uiCapabilities,
    }),
    bookMetadataEnrichmentStatus: "not-requested" as const,
  };
  ctx.setState({
    ...plain,
    ...(status === "enriching" ? { status: "success" } : {}),
  });
  return plain;
}

const isCurrentEnrichment = (
  ctx: KindleClippingsLandingOperationContext,
  parsed: KindleClippingsParseResult,
) => ctx.getState().parsed === parsed && ctx.getState().shouldEnrich;

/**
 * Gives `save` the enriched books. A newer import or choice of the user
 * replaces them, and then there is nothing to save.
 */
export function enrichImportEffect(
  ctx: KindleClippingsLandingOperationContext,
  options: {
    parsed: KindleClippingsParseResult;
    save: (changes: StoreLastImportStateOverrides) => Effect.Effect<void>;
  },
): Effect.Effect<void, unknown> {
  const { inputs } = ctx;
  const { parsed, save } = options;
  return Effect.gen(function* () {
    ctx.setState({ status: "enriching" });
    const books = yield* Effect.tryPromise({
      try: () => inputs.enrichBooks(parsed),
      catch: (error) => error,
    });
    if (!isCurrentEnrichment(ctx, parsed)) return;
    const compiledState = yield* Effect.try({
      try: () =>
        buildCompiledResultState({
          parsed,
          books,
          selectedBookKey: ctx.getState().selectedBookKey,
          query: ctx.getState().query,
          imageSupport: inputs.imageSupport ?? null,
          uiCapabilities: inputs.uiCapabilities,
        }),
      catch: (error) => error,
    });
    const enriched = {
      ...compiledState,
      bookMetadataEnrichmentStatus: "complete" as const,
      status: "success" as const,
    };
    ctx.setState(enriched);
    yield* save(enriched);
  });
}

/**
 * Finishes also after the page closes, because this is the first save of the
 * choice of the user.
 */
export function enrichParsedImportEffect(
  ctx: KindleClippingsLandingOperationContext,
  options: Parameters<typeof enrichImportEffect>[1],
): Effect.Effect<void, unknown> {
  return enrichImportEffect(ctx, options).pipe(
    Effect.tapError((error) =>
      Effect.suspend(() => {
        logEnrichmentFailure(ctx, error);
        if (!isCurrentEnrichment(ctx, options.parsed)) return Effect.void;
        const failed = {
          notice: ENRICHMENT_UNAVAILABLE_NOTICE,
          status: "success" as const,
        };
        ctx.setState(failed);
        return options.save(failed);
      }),
    ),
    Effect.uninterruptible,
  );
}
