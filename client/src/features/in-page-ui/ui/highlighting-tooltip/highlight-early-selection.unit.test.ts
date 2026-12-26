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

it("stays closed after the reader hides it and the page state changes", async () => {
  const { tooltip, globalLogic } = await setupTooltipApp();
  selectText(PAGE_TEXT);
  document.dispatchEvent(new window.Event("selectionchange"));
  expect(tooltip.state.isOpen).toBe(true);

  tooltip.closeTooltipByEscape();
  globalLogic.setViewerStorageReady(true);
  expect(tooltip.state.isOpen).toBe(false);
});
