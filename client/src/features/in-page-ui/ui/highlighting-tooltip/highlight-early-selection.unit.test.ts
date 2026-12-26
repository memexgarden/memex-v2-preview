import { expect, it } from "vitest";
import { selectText } from "./test-highlighting-tooltip";
import { setupTooltipApp } from "./test-tooltip-app";

// From https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/204
const PAGE_TEXT =
  "The action was successful, and no further information needs to be supplied.";

it("opens for text that was selected before it started", async () => {
  const { tooltip } = await setupTooltipApp();
  await tooltip.cleanup();
  selectText(PAGE_TEXT);

  await tooltip.initialize();
  expect(tooltip.state.isOpen).toBe(true);
  expect(tooltip.state.selectionRange?.toString()).toBe(PAGE_TEXT);
});

it("opens for text that was selected before the page was ready", async () => {
  const { tooltip, globalLogic } = await setupTooltipApp();
  globalLogic.setViewerStorageReady(false);
  selectText(PAGE_TEXT);
  document.dispatchEvent(new window.Event("selectionchange"));
  expect(tooltip.state.isOpen).toBe(false);

  globalLogic.setViewerStorageReady(true);
  expect(tooltip.state.isOpen).toBe(true);
  expect(tooltip.state.selectionRange?.toString()).toBe(PAGE_TEXT);
});

it("stays closed for a selection that the reader dismissed", async () => {
  const { tooltip, globalLogic } = await setupTooltipApp();
  const { range } = selectText(PAGE_TEXT);
  document.dispatchEvent(new window.Event("selectionchange"));
  expect(tooltip.state.isOpen).toBe(true);
  tooltip.closeTooltipByEscape();

  globalLogic.setViewerStorageReady(false);
  globalLogic.setViewerStorageReady(true);
  expect(tooltip.state.isOpen).toBe(false);

  // The same words, selected again on the blocked page, are a new selection.
  globalLogic.setViewerStorageReady(false);
  document.getSelection()!.removeAllRanges();
  document.dispatchEvent(new window.Event("selectionchange"));
  document.getSelection()!.addRange(range);
  document.dispatchEvent(new window.Event("selectionchange"));
  globalLogic.setViewerStorageReady(true);
  expect(tooltip.state.isOpen).toBe(true);
});
