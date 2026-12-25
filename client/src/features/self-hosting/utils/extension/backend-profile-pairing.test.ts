/** A web page of the server signs the extension in with a one-time code. */
import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  HOSTED_ID,
  LAB_ORIGIN,
  NOW,
  TEAM_ID,
  TEAM_ORIGIN,
  createBackendProfileRuntime,
  disposeBackendProfileRuntime,
  endExtensionLocks,
} from "./test-backend-profile-runtime";
import { sessionTokens } from "./test-extension-browser";

const PAIRING_KEY = "memex-self-hosting:pending-pairing:v1";
const STORE_KEY = "memex-self-hosting:backend-profiles:v1";
const PAIRING_PAGE = `${TEAM_ORIGIN}/auth/extension-pairing`;
const PAIRING_MINUTES = 5;
const NOT_PENDING =
  "This sign-in page is no longer valid. Select Sign in again on the Memex servers page.";

let runtime: ReturnType<typeof createBackendProfileRuntime>;
let browser: (typeof runtime)["browser"];
let nonce: string;

const pair = (
  message: Record<string, unknown> = {},
  sender: Record<string, unknown> = {},
) =>
  runtime.pair(
    { origin: TEAM_ORIGIN, instanceId: TEAM_ID, nonce, ...message },
    sender,
  );
const signedInAccount = () => runtime.signedInAccount(TEAM_ORIGIN, TEAM_ID);

beforeEach(async () => {
  runtime = createBackendProfileRuntime();
  browser = runtime.browser;
  runtime.startBackground();
  runtime.addServer(TEAM_ORIGIN, TEAM_ID);
  runtime.http.exchangePairingCode.mockReturnValue(
    Effect.succeed(sessionTokens("account")),
  );
  await runtime.command({ action: "add", origin: TEAM_ORIGIN });
  nonce = await runtime.beginPairing(TEAM_ID);
});

afterEach(async () => {
  await endExtensionLocks();
  disposeBackendProfileRuntime();
});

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
      error: "Select a Memex server that you added, then sign in.",
    });
  });

  it("exchanges the code and signs the profile in", async () => {
    expect(await pair()).toEqual({ status: "success" });

    expect(runtime.http.exchangePairingCode).toHaveBeenCalledWith({
      publicOrigin: TEAM_ORIGIN,
      instanceId: TEAM_ID,
      nonce,
      code: "c".repeat(40),
    });
    expect(signedInAccount()).toBe("account");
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
      message: NOT_PENDING,
    });
    expect(runtime.http.exchangePairingCode).not.toHaveBeenCalled();
    expect(browser.stored(PAIRING_KEY)).toBeDefined();
  });

  it("refuses a message when no request is pending", async () => {
    expect(await pair()).toEqual({ status: "success" });
    expect(await pair()).toEqual({
      status: "error",
      message: NOT_PENDING,
    });
    expect(runtime.http.exchangePairingCode).toHaveBeenCalledOnce();
  });

  it("refuses an expired request", async () => {
    const pending = browser.stored(PAIRING_KEY) as Record<string, unknown>;
    browser.store(PAIRING_KEY, { ...pending, expiresAt: NOW });
    expect(await pair()).toEqual({
      status: "error",
      message: NOT_PENDING,
    });
  });

  it("refuses another page of the server", async () => {
    expect(await pair({}, { url: `${TEAM_ORIGIN}/dashboard` })).toEqual({
      status: "error",
      message: "This page is not the sign-in page of the Memex server.",
    });
  });

  it("refuses a server without permission", async () => {
    browser.grantedOrigins.clear();
    expect(await pair()).toEqual({
      status: "error",
      message: "Memex can no longer access this server. Add the server again.",
    });
  });

  it("refuses a profile that was removed", async () => {
    // Removal also drops the permission, which the user can grant again.
    await runtime.command({ action: "remove", profileId: TEAM_ID });
    browser.grantedOrigins.add(`${TEAM_ORIGIN}/*`);
    expect(await pair()).toEqual({
      status: "error",
      message: "team.example is no longer in the list of Memex servers.",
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
      runtime.http.exchangePairingCode.mockReturnValue(
        Effect.promise(async () => {
          await change();
          return sessionTokens("account");
        }),
      );
      expect(await pair()).toEqual({
        status: "error",
        message: "This Memex server changed during the sign-in. Sign in again.",
      });
      expect(signedInAccount()).toBeUndefined();
      expect(browser.stored(PAIRING_KEY)).toBeDefined();
    },
  );

  describe("a newer request", () => {
    const refusal = {
      status: "error",
      message: NOT_PENDING,
    };
    /** The server answers this exchange when the test releases it. */
    const holdExchange = (accountId: string) => {
      const answer = Promise.withResolvers<void>();
      const cancelled = vi.fn();
      runtime.http.exchangePairingCode.mockReturnValueOnce(
        Effect.promise(() => answer.promise).pipe(
          Effect.as(sessionTokens(accountId)),
          Effect.onInterrupt(() => Effect.sync(cancelled)),
        ),
      );
      return { release: answer.resolve, cancelled };
    };
    const exchanges = (count: number) =>
      vi.waitFor(() =>
        expect(runtime.http.exchangePairingCode).toHaveBeenCalledTimes(count),
      );
    /** The browser answers this permission check when the test releases it. */
    const holdPermissionCheck = () => {
      const answer = Promise.withResolvers<boolean>();
      const check = vi
        .spyOn(chrome.permissions, "contains")
        .mockImplementationOnce(() => answer.promise);
      return {
        started: () => vi.waitFor(() => expect(check).toHaveBeenCalled()),
        release: () => answer.resolve(true),
      };
    };

    it("stays pending when the earlier exchange ends after it", async () => {
      const exchange = holdExchange("earlier");
      const earlier = pair();
      await exchanges(1);
      nonce = await runtime.beginPairing(TEAM_ID);
      exchange.release();

      expect(await earlier).toEqual(refusal);
      expect(signedInAccount()).toBeUndefined();
      expect(await pair()).toEqual({ status: "success" });
      expect(signedInAccount()).toBe("account");
    });

    it("keeps its session when the earlier exchange ends later", async () => {
      const exchange = holdExchange("earlier");
      const earlier = pair();
      await exchanges(1);
      nonce = await runtime.beginPairing(TEAM_ID);
      expect(await pair()).toEqual({ status: "success" });
      exchange.release();

      expect(await earlier).toEqual(refusal);
      expect(signedInAccount()).toBe("account");
    });

    it("of the same page signs in and cancels the slow exchange", async () => {
      const exchange = holdExchange("earlier");
      const slow = pair();
      await exchanges(1);
      expect(await pair()).toEqual({ status: "success" });

      expect(await slow).toEqual(refusal);
      expect(exchange.cancelled).toHaveBeenCalledOnce();
    });

    it("signs in when the earlier message continues during its exchange", async () => {
      const permission = holdPermissionCheck();
      const earlier = pair();
      await permission.started();
      nonce = await runtime.beginPairing(TEAM_ID);
      const exchange = holdExchange("newer");
      const newer = pair();
      await exchanges(1);
      permission.release();

      expect(await earlier).toEqual(refusal);
      exchange.release();
      expect(await newer).toEqual({ status: "success" });
      expect(signedInAccount()).toBe("newer");
    });

    it("keeps its session when the earlier message continues after it", async () => {
      const permission = holdPermissionCheck();
      const earlier = pair();
      await permission.started();
      nonce = await runtime.beginPairing(TEAM_ID);
      expect(await pair()).toEqual({ status: "success" });
      permission.release();

      expect(await earlier).toEqual(refusal);
      expect(runtime.http.exchangePairingCode).toHaveBeenCalledOnce();
      expect(signedInAccount()).toBe("account");
    });
  });

  it("reports a failed exchange", async () => {
    runtime.http.exchangePairingCode.mockReturnValue(
      Effect.fail(
        new Error("The Memex server did not accept the sign-in. Try again."),
      ),
    );
    expect(await pair()).toEqual({
      status: "error",
      message: "The Memex server did not accept the sign-in. Try again.",
    });
  });
});
