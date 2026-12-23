import type { SelectorEntity } from "@app/common/features/page-interactions/types";
import type { AnnotationBrowserServiceInterface } from "../services/types";

// Live pages such as X render their content after the document is ready, so
// the first anchoring pass can run before the highlighted text exists.
const UNANCHORED_HIGHLIGHT_RETRY_WINDOW_MS = 15_000;
const UNANCHORED_HIGHLIGHT_FAST_RETRY_PHASE_MS = 7_000;
const UNANCHORED_HIGHLIGHT_FAST_RETRY_INTERVAL_MS = 200;
const UNANCHORED_HIGHLIGHT_SLOW_RETRY_INTERVAL_MS = 1_000;

/**
 * Re-anchors highlights that the initial pass could not place, for pages
 * whose content renders after the document is ready. Attempts only run
 * after DOM mutations and stop once every highlight is anchored, the
 * retry window ends, or the caller calls the returned function.
 */
export function startUnanchoredHighlightRetries({
  browser,
  getSignal,
  getUnanchoredSelectors,
  isCurrent,
  onStop,
  renderHighlights,
  reportRenderFailure,
}: {
  browser: Pick<
    AnnotationBrowserServiceInterface,
    "createPageMutationObserver"
  >;
  getSignal: () => AbortSignal;
  getUnanchoredSelectors: () => SelectorEntity[];
  /** False after the highlights were cleared or rendered again. */
  isCurrent: () => boolean;
  onStop: () => void;
  renderHighlights: (selectors: SelectorEntity[]) => Promise<void>;
  reportRenderFailure: (error: unknown) => void;
}): () => void {
  const startedAt = Date.now();
  let domChangedSinceLastAttempt = true;
  let retryTimeout: ReturnType<typeof setTimeout> | null = null;
  const observer = browser.createPageMutationObserver(() => {
    domChangedSinceLastAttempt = true;
  });
  const stop = () => {
    observer.disconnect();
    if (retryTimeout != null) {
      clearTimeout(retryTimeout);
      retryTimeout = null;
    }
    onStop();
  };
  const scheduleNextAttempt = () => {
    const elapsedMs = Date.now() - startedAt;
    if (elapsedMs >= UNANCHORED_HIGHLIGHT_RETRY_WINDOW_MS) {
      stop();
      return;
    }
    retryTimeout = setTimeout(
      () => void attempt(),
      elapsedMs < UNANCHORED_HIGHLIGHT_FAST_RETRY_PHASE_MS
        ? UNANCHORED_HIGHLIGHT_FAST_RETRY_INTERVAL_MS
        : UNANCHORED_HIGHLIGHT_SLOW_RETRY_INTERVAL_MS,
    );
  };
  const attempt = async () => {
    retryTimeout = null;
    if (!isCurrent()) {
      return;
    }
    if (!domChangedSinceLastAttempt) {
      scheduleNextAttempt();
      return;
    }

    domChangedSinceLastAttempt = false;
    const unanchoredSelectors = getUnanchoredSelectors();
    if (unanchoredSelectors.length === 0) {
      stop();
      return;
    }

    const signal = getSignal();
    try {
      await renderHighlights(unanchoredSelectors);
    } catch (error) {
      if (signal.aborted) return;
      reportRenderFailure(error);
    }
    if (signal.aborted || !isCurrent()) {
      return;
    }
    if (getUnanchoredSelectors().length === 0) {
      stop();
      return;
    }
    scheduleNextAttempt();
  };

  observer.observe();
  scheduleNextAttempt();
  return stop;
}
