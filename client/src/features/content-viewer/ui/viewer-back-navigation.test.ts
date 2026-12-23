// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { openOriginalSourceUrl } from "./viewer-back-navigation";

afterEach(() => {
  vi.unstubAllGlobals();
});

it("opens the original page in a new tab, but not a local file", () => {
  const opened: unknown[][] = [];
  vi.stubGlobal("open", (...args: unknown[]) => void opened.push(args));
  openOriginalSourceUrl("file:///paper.pdf");
  openOriginalSourceUrl("https://example.com/one");
  expect(opened).toEqual([
    ["https://example.com/one", "_blank", "noopener,noreferrer"],
  ]);
});
