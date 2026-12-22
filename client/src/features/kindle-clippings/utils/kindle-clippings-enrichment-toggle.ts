import {
  buildCompiledResultState,
  getPlainBookMetadata,
} from "./kindle-clippings-book-view";
import type { KindleClippingsLandingOperationDeps } from "./kindle-clippings-landing-state";

const ENRICHMENT_UNAVAILABLE_NOTICE =
  "Parsed locally. Google Books enrichment is unavailable right now.";

/**
 * Turns the book enrichment of the parsed import on or off and saves the
 * import with the new book metadata.
 */
export function changeKindleClippingsEnrichment(
  deps: KindleClippingsLandingOperationDeps,
  nextValue: boolean,
): void {
  const { inputs } = deps;
  deps.setState({
    shouldEnrich: nextValue,
    enrichState: nextValue && deps.getState().parsed ? "running" : "pristine",
    enrichError: null,
  });
  const parsed = deps.getState().parsed;
  if (parsed && nextValue) {
    deps.setState({ status: "enriching" });
    void inputs
      .enrichBooks(parsed)
      .then((nextBooks) => {
        const state = deps.getState();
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
        deps.setState({
          ...compiledState,
          bookMetadataEnrichmentStatus: "complete",
          enrichState: "success",
          status: "success",
        });
        void deps.storeLastImportState({
          ...compiledState,
          bookMetadataEnrichmentStatus: "complete",
          status: "success",
        });
      })
      .catch((enrichmentError) => {
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: the save below is the first save of the enrichment choice of the user (shouldEnrich is not saved before it), so a signal check would lose the choice
        deps.logger.warn("Failed to enrich Kindle clipping books", {
          error: enrichmentError,
        });
        deps.setState({
          enrichState: "error",
          enrichError:
            enrichmentError instanceof Error
              ? enrichmentError.message
              : String(enrichmentError),
          notice: ENRICHMENT_UNAVAILABLE_NOTICE,
          status: "success",
        });
        void deps.storeLastImportState({
          notice: ENRICHMENT_UNAVAILABLE_NOTICE,
          status: "success",
        });
      });
  }
  const currentParsed = deps.getState().parsed;
  if (currentParsed && !nextValue) {
    const state = deps.getState();
    const compiledState = buildCompiledResultState({
      parsed: currentParsed,
      books: getPlainBookMetadata(currentParsed),
      selectedBookKey: state.selectedBookKey,
      query: state.query,
      imageSupport: inputs.imageSupport ?? null,
      uiCapabilities: inputs.uiCapabilities,
    });
    deps.setState({
      ...compiledState,
      bookMetadataEnrichmentStatus: "not-requested",
    });
    void deps.storeLastImportState({
      ...compiledState,
      bookMetadataEnrichmentStatus: "not-requested",
    });
  }
}
