import { getPreservedMobileViewerSearch } from "@/features/core/utils/open-in-viewer";
import { canOpenOriginalSourceUrl } from "./page-document-helpers";
import type { ContentViewerPageInputs } from "./page-model";

type BackNavigationInputs = Pick<
  ContentViewerPageInputs,
  "navigate" | "onLastBack"
>;

export function openOriginalSourceUrl(sourceUrl: string): void {
  if (typeof window === "undefined" || !canOpenOriginalSourceUrl(sourceUrl)) {
    return;
  }

  window.open(sourceUrl, "_blank", "noopener,noreferrer");
}

/** A tweet goes back to its source; anything else leaves the viewer. */
export function goBackFromViewerHeader({
  inputs,
  isMobilePhone,
  twitterSourceUrl,
}: {
  inputs: BackNavigationInputs;
  isMobilePhone: boolean;
  twitterSourceUrl: string | null | undefined;
}): void {
  if (
    twitterSourceUrl &&
    canOpenOriginalSourceUrl(twitterSourceUrl) &&
    typeof window !== "undefined"
  ) {
    window.location.assign(twitterSourceUrl);
    return;
  }

  goBack(inputs, isMobilePhone);
}

/** Leaves the reader for the page before it, or for the dashboard. */
export function goBack(
  inputs: BackNavigationInputs,
  isMobilePhone: boolean,
): void {
  const { onLastBack, navigate } = inputs;
  if (onLastBack) {
    onLastBack();
    return;
  }

  const dashboardHref = `/dashboard${getPreservedMobileViewerSearch(
    typeof window === "undefined" ? "" : window.location.search,
  )}`;
  navigate(dashboardHref, {
    replace: shouldReplaceMobileViewerBackWithDashboard(isMobilePhone),
  });
}

function shouldReplaceMobileViewerBackWithDashboard(
  isMobilePhone: boolean,
): boolean {
  if (!isMobilePhone || typeof window === "undefined") {
    return false;
  }

  const historyState = window.history.state as
    { idx?: unknown } | null | undefined;
  return typeof historyState?.idx !== "number" || historyState.idx <= 0;
}
