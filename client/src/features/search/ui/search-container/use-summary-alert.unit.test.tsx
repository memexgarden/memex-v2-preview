// @vitest-environment happy-dom
import { setupTest } from "./test-select-summary";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { it, expect, vi, onTestFinished } from "vitest";
import { useSummaryAlert } from "./use-summary-alert";

it("scrolls once per failure across virtual row remounts", async () => {
  const { logic } = await setupTest();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const scroll = vi.spyOn(HTMLElement.prototype, "scrollIntoView");
  const root = createRoot(document.createElement("div"));
  onTestFinished(async () => {
    await act(async () => root.unmount());
    scroll.mockRestore();
    vi.unstubAllGlobals();
  });
  function Row({ count }: { count: number }) {
    const { summaryErrorAlertRef } = useSummaryAlert({
      claimSummaryScroll: logic.claimSummaryScroll,
      selectSummaryErrorCount: count,
    });
    return <div ref={summaryErrorAlertRef} />;
  }
  await act(async () => root.render(<Row count={1} />));
  expect(scroll).toHaveBeenCalledTimes(1);
  await act(async () => root.render(null));
  await act(async () => root.render(<Row count={1} />));
  expect(scroll).toHaveBeenCalledTimes(1);
  await act(async () => root.render(<Row count={2} />));
  expect(scroll).toHaveBeenCalledTimes(2);
});
