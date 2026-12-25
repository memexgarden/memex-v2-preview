import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import { setupLogicTest } from "@/features/core/tests/full-application";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { TestCloudFunctionsService } from "@/features/cloud-functions/services/test-cloud-functions-service";
import { AccountChangedError } from "@/features/core/utils/require-current-account";
import { SettingsLogic } from "./logic";

const connectUrl = "https://x.example/authorize";
const missingRefreshToken =
  "X did not return a refresh token, so sync could not be connected.";

/** The settings page of a signed-in user. Only the link call of the auth server is a double. */
async function openSettings() {
  const app = await setupSharedReadApp();
  const { sql, first, storage, holdNext, bgModules, globalLogic } = app;
  const visited: string[] = [];
  window.location.assign = (url) => {
    visited.push(String(url));
  };
  const failures: unknown[] = [];
  bgModules.errorHandling.events.listen((event) => {
    if (event.type === "captureError") failures.push(event.options?.context);
  });
  const linkRequested = Promise.withResolvers<string | undefined>();
  const linkReply = Promise.withResolvers<string>();
  // The database client of the test has no session for the auth server.
  let sessionUserId = first.user.id;
  app.services.auth.linkOAuthIdentity = async (_provider, options) => {
    if (options.userId !== sessionUserId) throw new AccountChangedError();
    linkRequested.resolve(options?.redirectTo);
    const url = await linkReply.promise;
    if (options?.skipBrowserRedirect) return { url };
    window.location.assign(url);
  };
  const { logic } = await setupLogicTest(
    {},
    () =>
      new SettingsLogic({
        services: app.uiServices,
        bgModules,
        globalLogic,
        storage: {} as never,
        initialInputs: {
          events: globalLogic.events,
          uiCapabilities: createAppUICapabilities(),
          userProfileImageService: {
            convertImage: async ({ file }) => file,
            readFileAsBase64: async () => "",
          },
        },
      }),
  );
  failures.length = 0;
  const { getUserSettingsForSettingsRoute } = storage.user;
  let readsOfFullSettings = 0;
  const storedKeyRead = Promise.withResolvers<void>();
  let releaseStoredKey = Promise.resolve();
  storage.user.getUserSettingsForSettingsRoute = async (userId) => {
    readsOfFullSettings++;
    const isStoredKey = readsOfFullSettings === 1;
    const settings = await getUserSettingsForSettingsRoute.call(
      storage.user,
      userId,
    );
    if (isStoredKey) {
      storedKeyRead.resolve();
      await releaseStoredKey;
    }
    return settings;
  };
  return {
    logic,
    readsOfFullSettings: () => readsOfFullSettings,
    visited,
    failures,
    linkRequested: linkRequested.promise,
    linkReply,
    /** X sent the person back without a refresh token, and is not connected. */
    returnWithoutRefreshToken: () => {
      const statusRequested = Promise.withResolvers<void>();
      const statusReply = Promise.withResolvers<void>();
      storage.auth.storeXSyncConnectProviderToken({
        providerToken: randomUUID(),
        providerRefreshToken: null,
        expiresAt: Date.now() + 60_000,
      });
      const cloud = app.services.cloudFunctions;
      if (!(cloud instanceof TestCloudFunctionsService))
        throw new Error("Expected the test cloud service");
      cloud.setMockResponse("manage-x-sync", async () => {
        statusRequested.resolve();
        await statusReply.promise;
        return {
          status: {
            connected: false,
            enabled: false,
            authMode: null,
            xUsername: null,
            status: null,
            pausedAt: null,
            lastSuccessAt: null,
            lastErrorMessage: null,
            importState: {},
            canImport: false,
          },
        };
      });
      return {
        statusRequested: statusRequested.promise,
        answerStatus: statusReply.resolve,
      };
    },
    /** Another tab signed in, and this page did not hear of it yet. */
    signInSecondElsewhere: () => {
      sessionUserId = app.second.user.id;
    },
    signInSecond: async () => {
      await app.switchTo(app.second);
      globalLogic.acceptAuthenticatedUser(app.secondUser);
    },
    /** Holds the first request of the next key write. */
    holdNextKey: () => {
      storage.user.clearUserCache();
      return holdNext("user_profiles");
    },
    /** Holds the read that checks the stored key, the last step of the write. */
    holdStoredKey: () => {
      const { promise, resolve } = Promise.withResolvers<void>();
      releaseStoredKey = promise;
      return { reached: storedKeyRead.promise, release: resolve };
    },
    /** Holds the first database request after the stored key. */
    holdReadAfterKey: async () => {
      const { promise, resolve } = Promise.withResolvers<void>();
      releaseStoredKey = promise;
      await storedKeyRead.promise;
      storage.user.clearUserCache();
      const read = holdNext("user_profiles");
      resolve();
      return read;
    },
    storedMcpApiKey: async () => {
      const { rows } = await sql.query<{ key: string | null }>(
        "select settings->'mcpServer'->>'apiKey' as key from public.user_profiles where id=$1",
        [first.user.id],
      );
      return rows[0].key;
    },
  };
}

it("leaves for X from the open page", async () => {
  const page = await openSettings();
  const connect = page.logic.connectXSync();
  const returnUrl = new URL((await page.linkRequested) ?? "");
  expect(returnUrl.searchParams.get("xSyncConnectId")).toBeTruthy();

  page.linkReply.resolve(connectUrl);
  await connect;

  expect(page.visited).toEqual([connectUrl]);
}, 30000);

it("stays on the current page when the settings close before X answers", async () => {
  const page = await openSettings();
  const connect = page.logic.connectXSync();
  await page.linkRequested;

  const closed = page.logic.cleanup();
  page.linkReply.resolve(connectUrl);
  await Promise.all([connect, closed]);

  expect(page.visited).toEqual([]);
}, 30000);

it("says that the account changed when another tab signed in before the connect", async () => {
  const page = await openSettings();
  page.signInSecondElsewhere();

  await page.logic.connectXSync();

  expect(page.visited).toEqual([]);
  expect(page.logic.state.xSyncError).toBe(
    "Your account changed. Check which account is signed in, then try again.",
  );
}, 30000);

it("does not connect X for the next account", async () => {
  const page = await openSettings();
  const connect = page.logic.connectXSync();
  await page.linkRequested;

  await page.signInSecond();
  page.linkReply.resolve(connectUrl);
  await connect;

  expect(page.visited).toEqual([]);
  expect(page.logic.state.xSyncError).toBeNull();
}, 30000);

it("shows a failed X connection and lets the person try again", async () => {
  const page = await openSettings();
  const connect = page.logic.connectXSync();
  await page.linkRequested;

  page.linkReply.reject(new Error("X is not available"));
  await connect;

  expect(page.visited).toEqual([]);
  expect(page.logic.state.xSyncState).toBe("error");
  expect(page.logic.state.xSyncError).toBe("X is not available");
  expect(page.failures).toEqual(["settings-connect-x"]);
}, 30000);

it("reports a failed X connection and does not show it to the next account", async () => {
  const page = await openSettings();
  const connect = page.logic.connectXSync();
  await page.linkRequested;

  await page.signInSecond();
  page.linkReply.reject(new Error("X is not available"));
  await connect;

  expect(page.logic.state.xSyncError).toBeNull();
  expect(page.failures).toEqual(["settings-connect-x"]);
}, 30000);

it("shows and reports returned X tokens that the browser does not give", async () => {
  const page = await openSettings();
  // The browser blocks the session storage of the page.
  Object.defineProperty(window.sessionStorage, "getItem", {
    configurable: true,
    value: () => {
      throw new Error("The operation is insecure.");
    },
  });

  await page.logic.refreshXSync();

  expect(page.logic.state.xSyncState).toBe("error");
  expect(page.logic.state.xSyncError).toBe("The operation is insecure.");
  expect(page.failures).toEqual(["settings-x-sync"]);
}, 30000);

it("says that X gave no refresh token until the next connect", async () => {
  const page = await openSettings();
  const { answerStatus } = page.returnWithoutRefreshToken();
  answerStatus();

  await page.logic.refreshXSync();

  expect(page.logic.state.xSyncStatus?.connected).toBe(false);
  expect(page.logic.state.xSyncError).toBe(missingRefreshToken);

  const connect = page.logic.connectXSync();
  await page.linkRequested;
  expect(page.logic.state.xSyncError).toBeNull();
  page.linkReply.resolve(connectUrl);
  await connect;
}, 30000);

it("does not tell the next account about a missing refresh token", async () => {
  const page = await openSettings();
  const { answerStatus, statusRequested } = page.returnWithoutRefreshToken();
  const refresh = page.logic.refreshXSync();
  await statusRequested;

  await page.signInSecond();
  answerStatus();
  await refresh;

  expect(page.logic.state.xSyncError).toBeNull();
}, 30000);

it("stores the new MCP key after the page closes and starts no read for it", async () => {
  const page = await openSettings();
  const before = await page.storedMcpApiKey();
  const write = page.holdNextKey();
  const generated = page.logic.generateMcpApiKey();
  await write.reached;

  const closed = page.logic.cleanup();
  write.release();
  await Promise.all([generated, closed]);
  await vi.waitFor(async () => {
    expect(await page.storedMcpApiKey()).not.toBe(before);
  });
  // A read for the closed page would start in this time.
  await new Promise((resolve) => setTimeout(resolve, 100));

  // The page reads the settings back after the write.
  expect(page.readsOfFullSettings()).toBe(1);
  expect(page.failures).toEqual([]);
}, 30000);

it("does not show the next account the new MCP key", async () => {
  const page = await openSettings();
  const write = page.holdStoredKey();
  const generated = page.logic.generateMcpApiKey();
  await write.reached;

  await page.signInSecond();
  write.release();
  await generated;

  expect(page.logic.state.revealedMcpApiKey).toBeNull();
}, 30000);

it("never shows the next account a key while its reads run", async () => {
  const page = await openSettings();
  const shownKeys: unknown[] = [];
  const held = page.holdReadAfterKey();
  const generated = page.logic.generateMcpApiKey();
  const read = await held;
  await read.reached;
  shownKeys.push(page.logic.state.revealedMcpApiKey);

  await page.signInSecond();
  shownKeys.push(page.logic.state.revealedMcpApiKey);
  read.fail(new Error("offline"));
  await generated;
  shownKeys.push(page.logic.state.revealedMcpApiKey);

  expect(shownKeys).toEqual([null, null, null]);
  expect(page.logic.state.generateMcpApiKeyError).toBeNull();
  expect(page.failures).toEqual(["settings-generate-mcp-key"]);
}, 30000);

it("shows the new key when a read after it fails", async () => {
  const page = await openSettings();
  const held = page.holdReadAfterKey();
  const generated = page.logic.generateMcpApiKey();
  const read = await held;
  await read.reached;
  read.fail(new Error("offline"));
  await generated;

  expect(page.logic.state.revealedMcpApiKey).toBe(await page.storedMcpApiKey());
  expect(page.logic.state.generateMcpApiKeyError).toContain("offline");
  expect(page.failures).toEqual(["settings-generate-mcp-key"]);
}, 30000);

it("reports an MCP key that fails after the page closes once", async () => {
  const page = await openSettings();
  const write = page.holdNextKey();
  const generated = page.logic.generateMcpApiKey();
  await write.reached;

  const closed = page.logic.cleanup();
  write.fail(new Error("offline"));
  await Promise.all([generated, closed]);

  expect(page.failures).toEqual(["settings-generate-mcp-key"]);
}, 30000);
