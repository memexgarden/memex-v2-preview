// @vitest-environment jsdom

import { afterEach, describe, expect, test, vi } from "vitest";
import {
  UI_THEME_LOCAL_STORAGE_FALLBACK_KEY,
  UI_THEME_STORAGE_KEY,
  getStoredUIThemeSync,
  persistUIThemeToLocalStorage,
} from "./ui-theme-bootstrap";

function blockLocalStorage() {
  vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
    throw new DOMException("The operation is insecure.", "SecurityError");
  });
}

describe("stored UI theme", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    window.localStorage.clear();
  });

  test("reads the theme that it wrote, under both keys", () => {
    persistUIThemeToLocalStorage("light");

    expect(window.localStorage.getItem(UI_THEME_STORAGE_KEY)).toBe('"light"');
    expect(
      window.localStorage.getItem(UI_THEME_LOCAL_STORAGE_FALLBACK_KEY),
    ).toBe("light");
    expect(getStoredUIThemeSync()).toBe("light");
  });

  test("returns null when no theme is stored", () => {
    expect(getStoredUIThemeSync()).toBeNull();
  });

  test("uses the second key when the first key has no value", () => {
    window.localStorage.setItem(UI_THEME_LOCAL_STORAGE_FALLBACK_KEY, "dark");

    expect(getStoredUIThemeSync()).toBe("dark");
  });

  test("prefers the first key", () => {
    window.localStorage.setItem(UI_THEME_STORAGE_KEY, '"system"');
    window.localStorage.setItem(UI_THEME_LOCAL_STORAGE_FALLBACK_KEY, "dark");

    expect(getStoredUIThemeSync()).toBe("system");
  });

  test.each(["blue", '"blue"', "{", "null", ""])(
    "skips the wrong value %j",
    (value) => {
      window.localStorage.setItem(UI_THEME_STORAGE_KEY, value);
      expect(getStoredUIThemeSync()).toBeNull();

      window.localStorage.setItem(UI_THEME_LOCAL_STORAGE_FALLBACK_KEY, "light");
      expect(getStoredUIThemeSync()).toBe("light");
    },
  );

  test("returns null and does not throw when the browser blocks the storage", () => {
    blockLocalStorage();

    expect(getStoredUIThemeSync()).toBeNull();
    expect(() => persistUIThemeToLocalStorage("dark")).not.toThrow();
  });

  test("reads the second key when the read of the first key fails", () => {
    window.localStorage.setItem(UI_THEME_LOCAL_STORAGE_FALLBACK_KEY, "dark");
    const getItem = Storage.prototype.getItem;
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (
      this: Storage,
      key,
    ) {
      if (key === UI_THEME_STORAGE_KEY) {
        throw new DOMException("The read failed.", "SecurityError");
      }
      return getItem.call(this, key);
    });

    expect(getStoredUIThemeSync()).toBe("dark");
  });

  test("does not throw when the storage is full", () => {
    const setItem = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new DOMException("The storage is full.", "QuotaExceededError");
      });

    expect(() => persistUIThemeToLocalStorage("dark")).not.toThrow();
    expect(setItem).toHaveBeenCalledTimes(1);
  });

  test("returns null outside a window", () => {
    vi.stubGlobal("window", undefined);

    expect(getStoredUIThemeSync()).toBeNull();
    expect(() => persistUIThemeToLocalStorage("dark")).not.toThrow();
    vi.unstubAllGlobals();
  });
});
