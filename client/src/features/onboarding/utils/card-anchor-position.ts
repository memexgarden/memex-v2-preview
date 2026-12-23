const YOUTUBE_SUMMARIZE_BUTTON_SELECTOR =
  '[data-action-id="youtube-summarize"]';
const DASHBOARD_SEARCH_INPUT_SELECTOR =
  '[data-testid="dashboard-search-input-frame"]';
const ANCHORED_CARD_WIDTH_PX = 360;
const ANCHORED_CARD_EDGE_PX = 20;
const ANCHORED_CARD_GAP_PX = 16;

export interface OnboardingCardAnchorPosition {
  left: number;
  top?: number;
  bottom?: number;
}

function isSameAnchorPosition(
  a: OnboardingCardAnchorPosition | null,
  b: OnboardingCardAnchorPosition | null,
): boolean {
  return a?.left === b?.left && a?.top === b?.top && a?.bottom === b?.bottom;
}

/** The position of a card next to an element, or null when the element is not in view. */
function getCardAnchorPosition({
  browserWindow,
  selector,
  placement,
}: {
  browserWindow: Window;
  selector: string;
  placement: "above" | "below";
}): OnboardingCardAnchorPosition | null {
  const element = browserWindow.document.querySelector<HTMLElement>(selector);
  const rect = element?.getBoundingClientRect();
  if (
    rect == null ||
    rect.width === 0 ||
    rect.height === 0 ||
    rect.top >= browserWindow.innerHeight ||
    rect.bottom <= 0
  ) {
    return null;
  }
  const centeredLeft = rect.left + rect.width / 2 - ANCHORED_CARD_WIDTH_PX / 2;
  const maxLeft =
    browserWindow.innerWidth - ANCHORED_CARD_WIDTH_PX - ANCHORED_CARD_EDGE_PX;
  const left = Math.round(
    Math.max(ANCHORED_CARD_EDGE_PX, Math.min(centeredLeft, maxLeft)),
  );
  return placement === "above"
    ? {
        left,
        bottom: Math.round(
          browserWindow.innerHeight - rect.top + ANCHORED_CARD_GAP_PX,
        ),
      }
    : { left, top: Math.round(rect.bottom + ANCHORED_CARD_GAP_PX) };
}

interface OverlayCardAnchors {
  youtubeSummarizeAnchor: OnboardingCardAnchorPosition | null;
  dashboardSearchAnchor: OnboardingCardAnchorPosition | null;
}

export function getOverlayCardAnchors({
  browserWindow,
  isYoutubeOnboardingPage,
  isDashboardSearchPage,
}: {
  browserWindow: Window;
  isYoutubeOnboardingPage: boolean;
  isDashboardSearchPage: boolean;
}): OverlayCardAnchors {
  return {
    youtubeSummarizeAnchor: isYoutubeOnboardingPage
      ? getCardAnchorPosition({
          browserWindow,
          selector: YOUTUBE_SUMMARIZE_BUTTON_SELECTOR,
          placement: "above",
        })
      : null,
    dashboardSearchAnchor: isDashboardSearchPage
      ? getCardAnchorPosition({
          browserWindow,
          selector: DASHBOARD_SEARCH_INPUT_SELECTOR,
          placement: "below",
        })
      : null,
  };
}

export function areSameCardAnchors(
  a: OverlayCardAnchors,
  b: OverlayCardAnchors,
): boolean {
  return (
    isSameAnchorPosition(a.youtubeSummarizeAnchor, b.youtubeSummarizeAnchor) &&
    isSameAnchorPosition(a.dashboardSearchAnchor, b.dashboardSearchAnchor)
  );
}
