import { expect, it, vi } from "vitest";
import { setupTooltipApp } from "./test-tooltip-app";

it("ends a highlight click that waits for a frame when the tooltip closes", async () => {
  const { tooltip, highlight } = await setupTooltipApp();
  const { selectorId } = await highlight("Selected words");
  // A hidden page gives no frame.
  const request = vi.spyOn(window, "requestAnimationFrame").mockReturnValue(7);
  const cancel = vi.spyOn(window, "cancelAnimationFrame");

  const click = tooltip.handleHighlightClick({ contentId: selectorId });
  await vi.waitFor(() => expect(request).toHaveBeenCalled());
  await tooltip.cleanup();
  await click;

  expect(cancel).toHaveBeenCalledWith(7);
  expect(tooltip.state.isOpen).toBe(false);
}, 30_000);
