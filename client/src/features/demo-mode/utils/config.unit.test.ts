// @vitest-environment jsdom

import { afterEach, describe, expect, test, vi } from "vitest";
import {
  getDemoModeFromSearch,
  getLandingDemoConversionExpectedUserId,
  setLandingDemoConversionUserId,
} from "./config";
import { HERO_PREVIEW_SLUG } from "../types";

const USER_ID_KEY = "memex-landing-demo-conversion-user-id";
const SESSION_KEY = "memex-demo-mode-shadow-session:dashboard:research";
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

function blockSessionStorage() {
  vi.spyOn(window, "sessionStorage", "get").mockImplementation(() => {
    throw new DOMException("The operation is insecure.", "SecurityError");
  });
}

const readSessionId = () =>
  getDemoModeFromSearch("?demo=research", "dashboard")?.shadowSessionId;

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.sessionStorage.clear();
});

describe("landing demo conversion user", () => {
  test("keeps the user id for the tab and removes it again", () => {
    expect(getLandingDemoConversionExpectedUserId("")).toBeNull();

    setLandingDemoConversionUserId("user-1");
    expect(window.sessionStorage.getItem(USER_ID_KEY)).toBe("user-1");
    expect(getLandingDemoConversionExpectedUserId("")).toBe("user-1");

    setLandingDemoConversionUserId(null);
    expect(window.sessionStorage.getItem(USER_ID_KEY)).toBeNull();
    expect(getLandingDemoConversionExpectedUserId("")).toBeNull();
  });

  test("trims the stored id and ignores a blank id", () => {
    window.sessionStorage.setItem(USER_ID_KEY, "  user-1 ");
    expect(getLandingDemoConversionExpectedUserId("")).toBe("user-1");

    window.sessionStorage.setItem(USER_ID_KEY, "   ");
    expect(getLandingDemoConversionExpectedUserId("")).toBeNull();
  });

  test("returns null and does not throw when the browser blocks the storage", () => {
    blockSessionStorage();

    expect(() => setLandingDemoConversionUserId("user-1")).not.toThrow();
    expect(() => setLandingDemoConversionUserId(null)).not.toThrow();
    expect(getLandingDemoConversionExpectedUserId("")).toBeNull();
  });

  test("returns null outside a window", () => {
    vi.stubGlobal("window", undefined);

    expect(() => setLandingDemoConversionUserId("user-1")).not.toThrow();
    expect(getLandingDemoConversionExpectedUserId("")).toBeNull();
    vi.unstubAllGlobals();
  });
});

describe("demo session id", () => {
  test("makes one id for each tab and stores it", () => {
    const id = readSessionId();

    expect(id).toMatch(UUID);
    expect(window.sessionStorage.getItem(SESSION_KEY)).toBe(id);
    expect(readSessionId()).toBe(id);
  });

  test("trims the stored id and replaces a blank id", () => {
    window.sessionStorage.setItem(SESSION_KEY, " session-1 ");
    expect(readSessionId()).toBe("session-1");

    window.sessionStorage.setItem(SESSION_KEY, "  ");
    const id = readSessionId();
    expect(id).toMatch(UUID);
    expect(window.sessionStorage.getItem(SESSION_KEY)).toBe(id);
  });

  test("makes a new id for each call when the browser blocks the storage", () => {
    blockSessionStorage();

    const id = readSessionId();
    expect(id).toMatch(UUID);
    expect(readSessionId()).toMatch(UUID);
    expect(readSessionId()).not.toBe(id);
  });

  test("makes an id when the storage is full", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("The storage is full.", "QuotaExceededError");
    });

    expect(readSessionId()).toMatch(UUID);
  });

  test("does not store an id for the live preview", () => {
    expect(
      getDemoModeFromSearch(`?demo=${HERO_PREVIEW_SLUG}`)?.shadowSessionId,
    ).toBe(HERO_PREVIEW_SLUG);
    expect(window.sessionStorage).toHaveLength(0);
  });
});
