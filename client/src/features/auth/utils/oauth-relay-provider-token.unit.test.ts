// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  applyOAuthRelayProviderToken,
  consumeOAuthRelayProviderTokenFromWindow,
  storeOAuthRelayProviderToken,
  storeOAuthRelayProviderTokenFromUrl,
} from "./oauth-relay-provider-token";

const REQUEST_ID = "request-1";
const SESSION = {
  accessToken: "access",
  refreshToken: "refresh",
  expiresAt: null,
  tokenType: null,
  providerToken: null,
  providerRefreshToken: null,
};

const blockSessionStorage = () =>
  vi.spyOn(window, "sessionStorage", "get").mockImplementation(() => {
    throw new Error("Storage is blocked");
  });
const consume = (requestId = REQUEST_ID) =>
  consumeOAuthRelayProviderTokenFromWindow({ requestId, windowObject: window });

beforeEach(() => {
  vi.useFakeTimers();
  window.sessionStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("OAuth relay provider token", () => {
  it("gives the stored token to the session of its request, once", () => {
    storeOAuthRelayProviderToken({
      requestId: ` ${REQUEST_ID} `,
      providerToken: " provider ",
      providerRefreshToken: "",
    });

    expect(applyOAuthRelayProviderToken(SESSION, "request-2")).toBe(SESSION);
    expect(applyOAuthRelayProviderToken(SESSION, REQUEST_ID)).toEqual({
      ...SESSION,
      providerToken: "provider",
      providerRefreshToken: null,
    });
    expect(applyOAuthRelayProviderToken(SESSION, REQUEST_ID)).toBe(SESSION);
  });

  it("reads the token of a callback URL from the window of the popup", () => {
    storeOAuthRelayProviderTokenFromUrl({
      search: `?requestId=${REQUEST_ID}`,
      hash: "#provider_token=provider&provider_refresh_token=again",
    });

    expect(consume()).toEqual({
      providerToken: "provider",
      providerRefreshToken: "again",
    });
    expect(window.sessionStorage).toHaveLength(0);
  });

  it("removes a token that is too old", () => {
    const store = () =>
      storeOAuthRelayProviderToken({
        requestId: REQUEST_ID,
        providerToken: "provider",
      });

    store();
    vi.advanceTimersByTime(2 * 60 * 1000);
    expect(consume()).not.toBeNull();
    store();
    vi.advanceTimersByTime(2 * 60 * 1000 + 1);
    expect(consume()).toBeNull();
    store();
    vi.advanceTimersByTime(2 * 60 * 1000 + 1);
    expect(applyOAuthRelayProviderToken(SESSION, REQUEST_ID)).toBe(SESSION);
    expect(window.sessionStorage).toHaveLength(0);
  });

  it("ignores a missing request, a missing token and a damaged value", () => {
    storeOAuthRelayProviderToken({ requestId: " ", providerToken: "a" });
    storeOAuthRelayProviderToken({ requestId: "a", providerToken: null });
    expect(window.sessionStorage).toHaveLength(0);

    window.sessionStorage.setItem(
      `memex-oauth-relay-provider-token:${REQUEST_ID}`,
      "{",
    );
    expect(consume()).toBeNull();
    expect(window.sessionStorage).toHaveLength(0);
  });

  it("continues without a token when the browser blocks the storage", () => {
    blockSessionStorage();

    storeOAuthRelayProviderToken({ requestId: "a", providerToken: "b" });
    expect(applyOAuthRelayProviderToken(SESSION, "a")).toBe(SESSION);
    expect(consume("a")).toBeNull();
  });
});
