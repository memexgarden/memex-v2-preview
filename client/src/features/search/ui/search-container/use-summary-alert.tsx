import { useLayoutEffect, useRef } from "react";
import type { ResultCardHeightChangeHandler } from "../result-cards";

export function useSummaryAlert({
  claimSummaryScroll,
  selectSummaryErrorCount,
  heightMeasurementKey,
  onResultCardHeightMayChange,
}: {
  claimSummaryScroll: (count: number) => boolean;
  selectSummaryErrorCount?: number;
  heightMeasurementKey?: string;
  onResultCardHeightMayChange?: ResultCardHeightChangeHandler;
}) {
  const summaryErrorAlertRef = useRef<HTMLDivElement | null>(null);
  const hadSelectSummaryErrorRef = useRef(false);

  const hasSelectSummaryError = (selectSummaryErrorCount ?? 0) > 0;
  // Effect: re-measures this card's virtual row when its summary alert mounts or clears, and scrolls a new failure into view.
  useLayoutEffect(() => {
    const hadError = hadSelectSummaryErrorRef.current;
    hadSelectSummaryErrorRef.current = hasSelectSummaryError;
    if (hadError !== hasSelectSummaryError && heightMeasurementKey != null) {
      onResultCardHeightMayChange?.(heightMeasurementKey);
    }
    const nextErrorCount = selectSummaryErrorCount ?? 0;
    if (
      nextErrorCount > 0 &&
      summaryErrorAlertRef.current &&
      claimSummaryScroll(nextErrorCount)
    ) {
      summaryErrorAlertRef.current?.scrollIntoView({
        block: "nearest",
        inline: "nearest",
      });
    }
  }, [
    claimSummaryScroll,
    hasSelectSummaryError,
    heightMeasurementKey,
    onResultCardHeightMayChange,
    selectSummaryErrorCount,
  ]);
  return { summaryErrorAlertRef, hasSelectSummaryError };
}
