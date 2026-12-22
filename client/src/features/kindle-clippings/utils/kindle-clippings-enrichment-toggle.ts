import {
  buildCompiledResultState,
  getPlainBookMetadata,
} from "./kindle-clippings-book-view";
import type { KindleClippingsLandingOperationContext } from "./kindle-clippings-landing-state";

const ENRICHMENT_UNAVAILABLE_NOTICE =
  "Parsed locally. Google Books enrichment is unavailable right now.";

/**
 * Turns the book enrichment of the parsed import on or off and saves the
 * import with the new book metadata.
 */
export function changeKindleClippingsEnrichment(
  ctx: KindleClippingsLandingOperationContext,
  nextValue: boolean,
): void {
  const { inputs } = ctx;
  ctx.setState({
    shouldEnrich: nextValue,
    enrichState: nextValue && ctx.getState().parsed ? "running" : "pristine",
    enrichError: null,
  });
  const parsed = ctx.getState().parsed;
  if (parsed && nextValue) {
    ctx.setState({ status: "enriching" });
    void inputs
      .enrichBooks(parsed)
      .then((nextBooks) => {
        const state = ctx.getState();
        if (!state.parsed) {
          return;
        }
        const compiledState = buildCompiledResultState({
          parsed: state.parsed,
          books: nextBooks,
          selectedBookKey: state.selectedBookKey,
          query: state.query,
          imageSupport: inputs.imageSupport ?? null,
          uiCapabilities: inputs.uiCapabilities,
        });
        ctx.setState({
          ...compiledState,
          bookMetadataEnrichmentStatus: "complete",
          enrichState: "success",
          status: "success",
        });
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: this is the first save of the enrichment choice of the user, so it runs after the page closes.
        void ctx.deps.storeLastImportState({
          ...compiledState,
          bookMetadataEnrichmentStatus: "complete",
          status: "success",
        });
      })
      .catch((enrichmentError) => {
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: the save below is the first save of the enrichment choice of the user (shouldEnrich is not saved before it), so a signal check would lose the choice
        ctx.deps.logger.warn("Failed to enrich Kindle clipping books", {
          error: enrichmentError,
        });
        ctx.setState({
          enrichState: "error",
          enrichError:
            enrichmentError instanceof Error
              ? enrichmentError.message
              : String(enrichmentError),
          notice: ENRICHMENT_UNAVAILABLE_NOTICE,
          status: "success",
        });
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: this is the first save of the enrichment choice of the user, so it runs after the page closes.
        void ctx.deps.storeLastImportState({
          notice: ENRICHMENT_UNAVAILABLE_NOTICE,
          status: "success",
        });
      });
  }
  const currentParsed = ctx.getState().parsed;
  if (currentParsed && !nextValue) {
    const state = ctx.getState();
    const compiledState = buildCompiledResultState({
      parsed: currentParsed,
      books: getPlainBookMetadata(currentParsed),
      selectedBookKey: state.selectedBookKey,
      query: state.query,
      imageSupport: inputs.imageSupport ?? null,
      uiCapabilities: inputs.uiCapabilities,
    });
    ctx.setState({
      ...compiledState,
      bookMetadataEnrichmentStatus: "not-requested",
    });
    void ctx.deps.storeLastImportState({
      ...compiledState,
      bookMetadataEnrichmentStatus: "not-requested",
    });
  }
}
