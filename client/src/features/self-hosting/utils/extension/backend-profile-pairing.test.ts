/** A web page of the server signs the extension in with a one-time code. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  HOSTED_ID,
  LAB_ORIGIN,
  NOW,
  TEAM_ID,
  TEAM_ORIGIN,
  createBackendProfileRuntime,
  disposeBackendProfileRuntime,
} from "./test-backend-profile-runtime";
import { EXTENSION_ID } from "./test-extension-browser";

const PAIRING_KEY = "memex-self-hosting:pending-pairing:v1";
const STORE_KEY = "memex-self-hosting:backend-profiles:v1";
const CODE = "c".repeat(40);
const PAIRING_PAGE = `${TEAM_ORIGIN}/auth/extension-pairing`;
const PAIRING_MINUTES = 5;

let runtime: ReturnType<typeof createBackendProfileRuntime>;
let browser: (typeof runtime)["browser"];
let nonce: string;

/** The message of the content script on the pairing page. */
const pair = (
  message: Record<string, unknown> = {},
  sender: Record<string, unknown> = {},
) =>
  browser.send(
    {
      type: "MEMEX_EXTENSION_PAIRING_READY",
      instanceId: TEAM_ID,
      nonce,
      code: CODE,
      ...message,
    },
    {
      id: EXTENSION_ID,
      frameId: 0,
      tab: { id: 7 },
      url: `${PAIRING_PAGE}?nonce=${nonce}`,
      ...sender,
    } as chrome.runtime.MessageSender,
  );

beforeEach(async () => {
  runtime = createBackendProfileRuntime();
  browser = runtime.browser;
  runtime.startBackground();
  runtime.addServer(TEAM_ORIGIN, TEAM_ID);
  runtime.http.exchangePairingCode.mockResolvedValue({
    accessToken: "access",
    refreshToken: "refresh",
    expiresAt: null,
  });
  await runtime.command({ action: "add", origin: TEAM_ORIGIN });
  await runtime.command({ action: "begin-pairing", profileId: TEAM_ID });
  nonce = new URL(browser.openedTabs[0]).searchParams.get("nonce") ?? "";
});

afterEach(disposeBackendProfileRuntime);

describe("extension pairing", () => {
  it("opens the pairing page of a self-hosted server and keeps the request", async () => {
    expect(nonce).toMatch(/^[0-9a-f]{64}$/);
    expect(browser.openedTabs).toEqual([
      `${PAIRING_PAGE}?nonce=${nonce}&instance=${TEAM_ID}`,
    ]);
    expect(browser.stored(PAIRING_KEY)).toEqual({
      profileId: TEAM_ID,
      instanceId: TEAM_ID,
      origin: TEAM_ORIGIN,
      nonce,
      createdAt: NOW,
      expiresAt: NOW + PAIRING_MINUTES * 60_000,
    });
    expect(
      await runtime.command({ action: "begin-pairing", profileId: HOSTED_ID }),
    ).toEqual({
      ok: false,
      error: "Select a self-hosted profile before pairing",
    });
  });

  it("exchanges the code and signs the profile in", async () => {
    expect(await pair()).toEqual({ status: "success" });

    expect(runtime.http.exchangePairingCode).toHaveBeenCalledWith({
      publicOrigin: TEAM_ORIGIN,
      instanceId: TEAM_ID,
      nonce,
      code: CODE,
      signal: expect.any(AbortSignal),
    });
    expect(runtime.getPairingAuth).toHaveBeenCalledWith(
      expect.objectContaining({ id: TEAM_ID }),
    );
    expect(runtime.restoreSession).toHaveBeenCalledWith({
      access_token: "access",
      refresh_token: "refresh",
    });
    expect(browser.stored(PAIRING_KEY)).toBeUndefined();
  });

  it("reads the page from the tab when the sender has no URL", async () => {
    const tab = { id: 7, url: `${PAIRING_PAGE}/` };
    expect(await pair({}, { url: undefined, tab })).toEqual({
      status: "success",
    });
  });

  it.each([
    ["another extension", { id: "other" }],
    ["a frame", { frameId: 3 }],
    ["no tab", { tab: undefined }],
  ])("refuses a message from %s", async (_name, sender) => {
    expect(await pair({}, sender)).toEqual({
      status: "error",
      message: "Pairing must come from the Memex content bridge",
    });
  });

  it.each([
    ["another nonce", { nonce: "n".repeat(64) }, {}],
    ["another instance", { instanceId: HOSTED_ID }, {}],
    ["another origin", {}, { url: `${LAB_ORIGIN}/auth/extension-pairing` }],
    ["no page URL", {}, { url: undefined }],
  ])("refuses a message with %s", async (_name, message, sender) => {
    expect(await pair(message, sender)).toEqual({
      status: "error",
      message: "Pairing message does not match a pending request",
    });
    expect(runtime.http.exchangePairingCode).not.toHaveBeenCalled();
    expect(browser.stored(PAIRING_KEY)).toBeDefined();
  });

  it("refuses an expired request", async () => {
    const pending = browser.stored(PAIRING_KEY) as Record<string, unknown>;
    browser.store(PAIRING_KEY, { ...pending, expiresAt: NOW });
    expect(await pair()).toEqual({
      status: "error",
      message: "Pairing message does not match a pending request",
    });
  });

  it("refuses another page of the server", async () => {
    expect(await pair({}, { url: `${TEAM_ORIGIN}/dashboard` })).toEqual({
      status: "error",
      message: "Pairing page is not authorized",
    });
  });

  it("refuses a server without permission", async () => {
    browser.grantedOrigins.clear();
    expect(await pair()).toEqual({
      status: "error",
      message: "Instance origin permission was revoked",
    });
  });

  it("refuses a profile that was removed", async () => {
    // Removal also drops the permission, which the user can grant again.
    await runtime.command({ action: "remove", profileId: TEAM_ID });
    browser.grantedOrigins.add(`${TEAM_ORIGIN}/*`);
    expect(await pair()).toEqual({
      status: "error",
      message: "Pairing profile no longer exists",
    });
  });

  it.each([
    [
      "is removed",
      () => runtime.command({ action: "remove", profileId: TEAM_ID }),
    ],
    [
      "gets another session key",
      () =>
        browser.store(
          STORE_KEY,
          JSON.parse(
            JSON.stringify(browser.stored(STORE_KEY)).replace(
              `memex-auth:${TEAM_ID}`,
              "memex-auth:other",
            ),
          ),
        ),
    ],
  ])(
    "does not sign in when the profile %s during the exchange",
    async (_name, change) => {
      runtime.http.exchangePairingCode.mockImplementation(async () => {
        await change();
        return {
          accessToken: "access",
          refreshToken: "refresh",
          expiresAt: null,
        };
      });
      expect(await pair()).toEqual({
        status: "error",
        message: "Pairing profile changed during sign-in",
      });
      expect(runtime.restoreSession).not.toHaveBeenCalled();
      expect(browser.stored(PAIRING_KEY)).toBeDefined();
    },
  );

  describe("a newer request", () => {
    const session = (accessToken: string) => ({
      accessToken,
      refreshToken: "refresh",
      expiresAt: null,
    });
    const refusal = {
      status: "error",
      message: "Pairing message does not match a pending request",
    };
    const holdExchange = () => {
      const exchange = Promise.withResolvers<ReturnType<typeof session>>();
      runtime.http.exchangePairingCode.mockReturnValueOnce(exchange.promise);
      return exchange;
    };
    const exchanges = (count: number) =>
      vi.waitFor(() =>
        expect(runtime.http.exchangePairingCode).toHaveBeenCalledTimes(count),
      );

    it("stays pending when the earlier exchange ends after it", async () => {
      const exchange = holdExchange();
      const earlier = pair();
      await exchanges(1);
      await runtime.command({ action: "begin-pairing", profileId: TEAM_ID });
      const newer = browser.stored(PAIRING_KEY);
      exchange.resolve(session("earlier"));

      expect(await earlier).toEqual(refusal);
      expect(runtime.restoreSession).not.toHaveBeenCalled();
      expect(browser.stored(PAIRING_KEY)).toEqual(newer);
    });

    it("keeps its session when the earlier exchange ends later", async () => {
      const exchange = holdExchange();
      const earlier = pair();
      await exchanges(1);
      await runtime.command({ action: "begin-pairing", profileId: TEAM_ID });
      nonce = new URL(browser.openedTabs[1]).searchParams.get("nonce") ?? "";
      expect(await pair()).toEqual({ status: "success" });
      exchange.resolve(session("earlier"));

      expect(await earlier).toEqual(refusal);
      expect(
        runtime.restoreSession.mock.calls.map(
          ([{ access_token }]) => access_token,
        ),
      ).toEqual(["access"]);
    });

    it("of the same page signs in and cancels the slow exchange", async () => {
      holdExchange();
      const slow = pair();
      await exchanges(1);
      expect(await pair()).toEqual({ status: "success" });

      const [{ signal }] = runtime.http.exchangePairingCode.mock.calls[0];
      expect(signal.aborted).toBe(true);
      void slow;
    });
  });

  it("reports a failed exchange", async () => {
    runtime.http.exchangePairingCode.mockRejectedValue(
      new Error("Pairing exchange failed with HTTP 410"),
    );
    expect(await pair()).toEqual({
      status: "error",
      message: "Pairing exchange failed with HTTP 410",
    });
  });
});
