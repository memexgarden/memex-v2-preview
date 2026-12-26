import { readFile } from "node:fs/promises";
import { expect, it, onTestFinished } from "vitest";
import type {
  ManageXSyncInput,
  XSyncImportState,
} from "@app/common/features/x-sync/types";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import { setupLogicTest } from "@/features/core/tests/full-application";
import {
  answerOutside,
  runOnTestServer,
  takenTestServer,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { CloudFunctionsService } from "@/features/cloud-functions/services/cloud-functions-service";
import { testPublishableKey } from "../../../../../testing/e2e/pglite/project";
import { SettingsLogic } from "./logic";

runOnTestServer();

const capturedXUserBody: string = JSON.parse(
  (
    await readFile(
      new URL(
        "../../../../../server/src/features/twitter/testing/captures/x-api-user-NASA.json",
        import.meta.url,
      ),
    )
  ).toString(),
).outcome.body;
const capturedXUser: { id: string; username: string } =
  JSON.parse(capturedXUserBody).data;
const xPostListQuery = new URLSearchParams({
  "tweet.fields":
    "author_id,created_at,entities,attachments,referenced_tweets,note_tweet,article",
  expansions:
    "author_id,attachments.media_keys,referenced_tweets.id,referenced_tweets.id.author_id",
  "user.fields": "name,username,profile_image_url,verified,verified_type",
  "media.fields":
    "type,url,preview_image_url,variants,duration_ms,width,height,alt_text",
  max_results: "5",
}).toString();

async function answerExternalXApi() {
  const json = "application/json; charset=utf-8";
  await answerOutside({
    address: "https://api.x.com/2/users/me?user.fields=public_metrics",
    body: capturedXUserBody,
    contentType: json,
  });
  await answerOutside({
    address: `https://api.x.com/2/users/${capturedXUser.id}/bookmarks?${xPostListQuery}`,
    body: JSON.stringify({ data: [] }),
    contentType: json,
  });
  await answerOutside({
    address: `https://api.x.com/2/users/${capturedXUser.id}/liked_tweets?${xPostListQuery}`,
    body: JSON.stringify({ data: [] }),
    contentType: json,
  });
  await answerOutside({
    address: "https://api.x.com/2/oauth2/token",
    body: JSON.stringify({
      access_token: ["x", "access", "renewed"].join("-"),
      refresh_token: ["x", "refresh", "renewed"].join("-"),
    }),
    contentType: json,
  });
  await answerOutside({
    address: "https://api.x.com/2/activity/subscriptions",
    body: JSON.stringify({
      data: { subscription: { subscription_id: "sub-1" } },
    }),
    contentType: json,
  });
}

async function returnFromX(
  { bgModules }: Awaited<ReturnType<typeof setupSharedReadApp>>,
  userId: string,
) {
  await answerExternalXApi();
  const connectId = await bgModules.auth.startXSyncConnect({ userId });
  const providerToken = ["x", "tok"].join("-");
  const providerRefreshToken = ["x", "ref"].join("-");
  await bgModules.auth.storeXSyncConnectProviderTokenFromUrl({
    search: `?xSyncConnect=1&xSyncConnectId=${connectId}`,
    hash: `#provider_token=${providerToken}&provider_refresh_token=${providerRefreshToken}`,
  });
}

async function createSettingsPage(options?: { returnedFromX?: boolean }) {
  const app = await setupSharedReadApp();
  app.answerOnServer("manage-x-sync");
  const { bgModules, globalLogic } = app;
  const stored = async (userId = app.first.user.id) => {
    const { rows } = await app.sql.query<{
      x_user_id: string;
      x_username: string;
      auth_mode: string;
      enabled: boolean;
      status: string;
      import_state: XSyncImportState;
    }>(
      "select x_user_id, x_username, auth_mode, enabled, status, import_state from public.x_sync_connections where user_id = $1",
      [userId],
    );
    return rows[0] ?? null;
  };
  onTestFinished(async () => {
    await app.sql.query(
      "delete from public.x_sync_connections where user_id = any($1::uuid[])",
      [[app.first.user.id, app.second.user.id]],
    );
  });
  const failures: unknown[] = [];
  bgModules.errorHandling.events.listen((event) => {
    if (event.type === "captureError") failures.push(event.options?.context);
  });
  if (options?.returnedFromX) await returnFromX(app, app.first.user.id);
  const createInstance = () =>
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
    });
  return { app: { ...app, stored }, createInstance, failures };
}

async function openSettings() {
  const { app, createInstance, failures } = await createSettingsPage();
  const { logic } = await setupLogicTest({}, createInstance);
  failures.length = 0;
  return { ...app, logic, failures };
}

// Delay one HTTP exchange without replacing the function or its response.
function holdXRequest(app: Awaited<ReturnType<typeof setupSharedReadApp>>) {
  const { origin } = takenTestServer();
  const reached = Promise.withResolvers<AbortSignal>();
  const release = Promise.withResolvers<void>();
  const requests: ManageXSyncInput[] = [];
  const intercept: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const body: ManageXSyncInput = await request.clone().json();
    requests.push(body);
    if (requests.length === 1) {
      const response =
        body.action === "status" ? await fetch(request) : undefined;
      reached.resolve(request.signal);
      await release.promise;
      if (response) return response;
    }
    return fetch(request);
  };
  const server = new CloudFunctionsService({
    db: app.db,
    getServices: () => app.services,
    getApiUrl: () => origin,
    getFunctionsUrl: () => origin,
    getPublishableKey: () => testPublishableKey,
    getAuthClient: () => {
      throw new Error("X sync must send the account access token");
    },
    // A request header selects direct HTTP so the transport can hold the response.
    getFunctionRequestHeaders: () => ({ Accept: "application/json" }),
    fetch: intercept,
  });
  const writeSignals: (AbortSignal | undefined)[] = [];
  app.cloud.setMockResponse(
    "manage-x-sync",
    (
      input: ManageXSyncInput,
      options: { accessToken?: string; signal?: AbortSignal },
    ) => {
      if (input.action === "status")
        return server.callFunction("manage-x-sync", input, options);
      writeSignals.push(options.signal);
      return server.callFunction("manage-x-sync", input, {
        accessToken: options.accessToken,
      });
    },
  );
  onTestFinished(() => release.resolve());
  return {
    requests,
    writeSignals,
    reached: reached.promise,
    release: release.resolve,
  };
}

const connected = {
  x_user_id: capturedXUser.id,
  x_username: capturedXUser.username,
  auth_mode: "memex",
  enabled: true,
  status: "connected",
};

async function seedImportAccount(
  page: Awaited<ReturnType<typeof openSettings>>,
) {
  await page.sql.query(
    "insert into public.x_sync_connections(user_id, x_user_id, x_username, auth_mode) values ($1, $2, $3, 'own_keys')",
    [page.first.user.id, capturedXUser.id, capturedXUser.username],
  );
}

it("applies the stored X sync status while Settings stays open", async () => {
  const page = await openSettings();
  await seedImportAccount(page);
  const hold = holdXRequest(page);
  const refresh = page.logic.refreshXSync();
  expect((await hold.reached).aborted).toBe(false);
  hold.release();
  await refresh;
  expect(hold.requests).toEqual([{ action: "status" }]);
  expect(page.logic.state.xSyncStatus).toEqual({
    connected: true,
    enabled: true,
    status: "connected",
    pausedAt: null,
    lastSuccessAt: null,
    lastErrorMessage: null,
    importState: {},
    xUsername: capturedXUser.username,
    authMode: "own_keys",
    canImport: true,
  });
  expect(page.logic.state.xSyncState).toBe("success");
  expect(page.logic.state.xSyncError).toBeNull();
  expect(page.failures).toEqual([]);
}, 30000);

it("cancels an in-flight status read on close and ignores the late reply", async () => {
  const { app, createInstance, failures } = await createSettingsPage();
  const hold = holdXRequest(app);
  const logic = createInstance();
  const initialized = logic.initialize().catch(() => undefined);
  const signal = await hold.reached;
  expect(signal.aborted).toBe(false);
  expect(logic.state.xSyncStatus).toBeNull();
  await Promise.all([logic.cleanup(), initialized]);
  expect(signal.aborted).toBe(true);
  hold.release();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(logic.state.xSyncStatus).toBeNull();
  expect(hold.requests).toEqual([{ action: "status" }]);
  expect(await app.stored()).toBeNull();
  expect(failures).toEqual([]);
}, 30000);

it.each([false, true])(
  "submits the import after close with a pending status read: %s",
  async (queued) => {
    const page = await openSettings();
    await seedImportAccount(page);
    const hold = holdXRequest(page);
    const refresh = queued ? page.logic.refreshXSync() : undefined;
    if (queued) await hold.reached;
    const started = page.logic.startXSyncImport(["bookmark"]);
    const signal = await hold.reached;
    await page.logic.cleanup();
    expect(signal.aborted).toBe(queued);
    hold.release();
    await Promise.all([refresh, started]);
    expect(hold.writeSignals).toEqual([undefined]);
    expect(hold.requests).toEqual([
      ...(queued ? [{ action: "status" }] : []),
      { action: "start-import", feeds: ["bookmark"] },
    ]);
    // The browser test server has no worker. The handler records the failed dispatch.
    expect((await page.stored())?.import_state).toMatchObject({
      bookmark: {
        status: "failed",
        processedCount: 0,
        errorMessage: expect.stringContaining("The import could not start"),
      },
    });
    expect(page.failures).toEqual(["settings-x-sync"]);
  },
  30000,
);

it("persists a returning X connect write after Settings closes", async () => {
  const { app, createInstance, failures } = await createSettingsPage({
    returnedFromX: true,
  });
  const hold = holdXRequest(app);
  const logic = createInstance();
  const initialized = logic.initialize().catch(() => undefined);
  const signal = await hold.reached;
  expect(await app.stored()).toBeNull();
  const closed = logic.cleanup();
  expect(signal.aborted).toBe(false);
  hold.release();
  await Promise.all([initialized, closed]);
  expect(hold.writeSignals).toEqual([undefined]);
  expect(hold.requests.map((input) => input.action)).toEqual(["connect"]);
  expect(await app.stored()).toMatchObject(connected);
  expect(failures).toEqual([]);
}, 30000);

async function queueBehindDisconnect() {
  const page = await openSettings();
  await seedImportAccount(page);
  const hold = holdXRequest(page);
  const started = page.logic.disconnectXSync();
  await hold.reached;
  expect(hold.requests).toEqual([{ action: "disconnect" }]);
  return {
    ...page,
    get actions() {
      return hold.requests.slice(1).map((input) => input.action);
    },
    release() {
      hold.release();
      return started;
    },
  };
}

it("finishes a queued X return exactly once after close", async () => {
  const page = await queueBehindDisconnect();
  await returnFromX(page, page.first.user.id);
  const refresh = page.logic.refreshXSync();
  await page.logic.cleanup();
  await Promise.all([page.release(), refresh]);
  expect(page.actions).toEqual(["connect"]);
  expect(await page.stored()).toMatchObject(connected);
  await page.logic.initialize();
  expect(page.actions).toEqual(["connect", "status"]);
  expect(page.failures).toEqual([]);
}, 30000);

it("only reads status for the restarted page when the old refresh was queued", async () => {
  const page = await queueBehindDisconnect();
  const refresh = page.logic.refreshXSync();
  await page.logic.cleanup();
  const restarted = page.logic.initialize();
  await Promise.all([page.release(), refresh, restarted]);
  expect(await page.stored()).toBeNull();
  expect(page.actions).toEqual(["status"]);
  expect(page.failures).toEqual([]);
}, 30000);

it("leaves the next account's X return for its own refresh after restart", async () => {
  const page = await queueBehindDisconnect();
  const refresh = page.logic.refreshXSync();
  await page.logic.cleanup();
  await page.switchTo(page.second);
  page.globalLogic.acceptAuthenticatedUser(page.secondUser);
  await returnFromX(page, page.second.user.id);
  const restarted = page.logic.initialize();
  await Promise.all([page.release(), refresh, restarted]);
  expect(page.actions).toEqual(["connect"]);
  expect(await page.stored()).toBeNull();
  expect(await page.stored(page.second.user.id)).toMatchObject(connected);
  expect(page.failures).toEqual(["settings-earlier-account-failed"]);
}, 30000);
