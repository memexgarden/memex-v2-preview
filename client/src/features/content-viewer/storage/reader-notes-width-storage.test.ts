// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  applyStoredReaderNotesWidth,
  readReaderNotesWidth,
  rememberReaderNotesWidth,
} from "./reader-notes-width-storage";

const appliedWidth = () =>
  document.documentElement.style.getPropertyValue("--memex-reader-notes-width");

beforeEach(() => {
  vi.stubGlobal("innerWidth", 1_000);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.localStorage.clear();
  document.documentElement.removeAttribute("style");
});

it("remembers a width that fits the viewport", () => {
  expect(readReaderNotesWidth(window)).toBe(410);
  expect(rememberReaderNotesWidth(window, 555.4)).toBe(555);
  expect(appliedWidth()).toBe("555px");
  expect(readReaderNotesWidth(window)).toBe(555);

  expect(rememberReaderNotesWidth(window, 9_000)).toBe(700);
  expect(window.localStorage.getItem("memex:reader-notes-width")).toBe("700");
  vi.stubGlobal("innerWidth", 600);
  applyStoredReaderNotesWidth(window);
  expect(appliedWidth()).toBe("420px");
});

it("uses the default for a stored value or storage that cannot be read", () => {
  window.localStorage.setItem("memex:reader-notes-width", "wide");
  expect(readReaderNotesWidth(window)).toBe(410);

  vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
    throw new DOMException("Blocked", "SecurityError");
  });
  expect(readReaderNotesWidth(window)).toBe(410);
});
