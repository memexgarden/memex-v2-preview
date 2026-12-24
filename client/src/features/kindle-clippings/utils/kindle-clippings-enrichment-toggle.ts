import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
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

/** The save shows and reports its own failure. */
function saveImportEffect(
  ctx: KindleClippingsLandingOperationContext,
  overrides: StoreLastImportStateOverrides,
): Effect.Effect<void> {
  return Effect.ignore(
    Effect.tryPromise(() => ctx.deps.storeLastImportState(overrides)),
  );
}

/**
 * Turns the book enrichment of the parsed import on or off and saves the
 * import with the new book metadata.
 */
export function changeKindleClippingsEnrichment(
  ctx: KindleClippingsLandingOperationContext,
  nextValue: boolean,
): void {
  const { inputs } = ctx;
  const { parsed, selectedBookKey, query } = ctx.getState();
  ctx.setState({
    shouldEnrich: nextValue,
    enrichState: nextValue && parsed ? "running" : "pristine",
    enrichError: null,
  });
  if (!parsed) return;
  if (nextValue) {
    ctx.setState({ status: "enriching" });
    void runBoundaryEffect(enrichParsedImportEffect(ctx, parsed));
    return;
  }
  const compiledState = buildCompiledResultState({
    parsed,
    books: getPlainBookMetadata(parsed),
    selectedBookKey,
    query,
    imageSupport: inputs.imageSupport ?? null,
    uiCapabilities: inputs.uiCapabilities,
  });
  ctx.setState({
    ...compiledState,
    bookMetadataEnrichmentStatus: "not-requested",
    ...(ctx.getState().status === "enriching" ? { status: "success" } : {}),
  });
  void runBoundaryEffect(
    saveImportEffect(ctx, {
      ...compiledState,
      bookMetadataEnrichmentStatus: "not-requested",
    }),
  );
}

/**
 * Finishes also after the page closes, because this is the first save of the
 * choice of the user. A newer import or choice replaces it.
 */
function enrichParsedImportEffect(
  ctx: KindleClippingsLandingOperationContext,
  parsed: KindleClippingsParseResult,
): Effect.Effect<void> {
  const { inputs } = ctx;
  const isCurrent = () =>
    ctx.getState().parsed === parsed && ctx.getState().shouldEnrich;
  return Effect.gen(function* () {
    const books = yield* Effect.tryPromise({
      try: () => inputs.enrichBooks(parsed),
      catch: (error) => error,
    });
    if (!isCurrent()) return;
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
    ctx.setState({
      ...compiledState,
      bookMetadataEnrichmentStatus: "complete",
      enrichState: "success",
      status: "success",
    });
    yield* saveImportEffect(ctx, {
      ...compiledState,
      bookMetadataEnrichmentStatus: "complete",
      status: "success",
    });
  }).pipe(
    Effect.catch((error) =>
      Effect.suspend(() => {
        logEnrichmentFailure(ctx, error);
        if (!isCurrent()) return Effect.void;
        ctx.setState({
          enrichState: "error",
          enrichError: error instanceof Error ? error.message : String(error),
          notice: ENRICHMENT_UNAVAILABLE_NOTICE,
          status: "success",
        });
        return saveImportEffect(ctx, {
          notice: ENRICHMENT_UNAVAILABLE_NOTICE,
          status: "success",
        });
      }),
    ),
    Effect.uninterruptible,
  );
}
