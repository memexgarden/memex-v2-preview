import { expect, it } from "vitest";
import type {
  ManageXSyncInput,
  XSyncStatus,
} from "@app/common/features/x-sync/types";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import { setupLogicTest } from "@/features/core/tests/full-application";
import {
  holdCloudCalls,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { SettingsLogic } from "./logic";

const CONNECTED_STATUS: XSyncStatus = {
  connected: true,
  enabled: true,
  authMode: "memex",
  xUsername: "NASA",
  status: "connected",
  pausedAt: null,
  lastSuccessAt: "2026-04-10T10:00:00.000Z",
  lastErrorMessage: null,
  importState: {
    bookmark: { status: "running", processedCount: 12 },
  },
  canImport: true,
};

async function createSettingsPage(options?: { returnedFromX?: boolean }) {
  const app = await setupSharedReadApp();
  const { bgModules, globalLogic } = app;
  const failures: unknown[] = [];
  bgModules.errorHandling.events.listen((event) => {
    if (event.type === "captureError") failures.push(event.options?.context);
  });
  if (options?.returnedFromX) {
    const connectId = await bgModules.auth.startXSyncConnect({
      userId: app.first.user.id,
    });
    const providerToken = ["x", "tok"].join("-");
    const providerRefreshToken = ["x", "ref"].join("-");
    await bgModules.auth.storeXSyncConnectProviderTokenFromUrl({
      search: `?xSyncConnect=1&xSyncConnectId=${connectId}`,
      hash: `#provider_token=${providerToken}&provider_refresh_token=${providerRefreshToken}`,
    });
  }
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
  return { app, createInstance, failures };
}

async function openSettings() {
  const { app, createInstance, failures } = await createSettingsPage();
  const { logic } = await setupLogicTest({}, createInstance);
  failures.length = 0;
  return { ...app, logic, failures };
}

async function openPendingSettings(options?: { returnedFromX?: boolean }) {
  const { app, createInstance, failures } = await createSettingsPage(options);
  const calls = holdCloudCalls<ManageXSyncInput>(app.cloud, "manage-x-sync");
  const logic = createInstance();
  const initialized = logic.initialize().catch(() => undefined);
  return { ...app, logic, initialized, calls, failures };
}

it("applies the X sync status reply while Settings stays open", async () => {
  const page = await openSettings();
  const calls = holdCloudCalls<ManageXSyncInput>(page.cloud, "manage-x-sync");
  const refresh = page.logic.refreshXSync();
  const call = await calls.next();

  expect(call.input).toEqual({ action: "status" });
  expect(call.signal?.aborted).toBe(false);

  call.reply.resolve({ status: CONNECTED_STATUS });
  await refresh;

  expect(page.logic.state.xSyncStatus).toEqual(CONNECTED_STATUS);
  expect(page.logic.state.xSyncState).toBe("success");
  expect(page.logic.state.xSyncError).toBeNull();
  expect(page.failures).toEqual([]);
}, 30000);

it("cancels an in-flight pure X status read on close, ignores a stale reply, and issues no disconnect", async () => {
  const page = await openPendingSettings();
  const call = await page.calls.next();

  expect(call.input).toEqual({ action: "status" });
  expect(call.signal).toBeDefined();
  expect(call.signal?.aborted).toBe(false);
  expect(page.logic.state.xSyncStatus).toBeNull();

  const closed = page.logic.cleanup();
  await Promise.all([page.initialized, closed]);

  expect(call.signal?.aborted).toBe(true);

  call.reply.resolve({ status: CONNECTED_STATUS });
  await new Promise((resolve) => setTimeout(resolve, 0));

  expect(page.logic.state.xSyncStatus).toBeNull();
  expect(page.calls.calls.map(({ input }) => input)).toEqual([
    { action: "status" },
  ]);
  expect(page.failures).toEqual([]);
}, 30000);

it("does not cancel an accepted X import worker when Settings closes", async () => {
  const page = await openSettings();
  const calls = holdCloudCalls<ManageXSyncInput>(page.cloud, "manage-x-sync");
  const started = page.logic.startXSyncImport(["bookmark"]);
  const call = await calls.next();

  expect(call.input).toEqual({ action: "start-import", feeds: ["bookmark"] });
  expect(call.signal).toBeUndefined();

  const closed = page.logic.cleanup();
  call.reply.resolve({ status: CONNECTED_STATUS });
  await Promise.all([started, closed]);

  expect(calls.calls.map(({ input }) => input)).toEqual([
    { action: "start-import", feeds: ["bookmark"] },
  ]);
  expect(page.failures).toEqual([]);
}, 30000);

it("cancels a pure X status read on close while still running a queued accepted worker", async () => {
  const page = await openSettings();
  const calls = holdCloudCalls<ManageXSyncInput>(page.cloud, "manage-x-sync");
  const refresh = page.logic.refreshXSync();
  const statusCall = await calls.next(0);
  const started = page.logic.startXSyncImport(["bookmark"]);

  const closed = page.logic.cleanup();
  const importCall = await calls.next(1);

  expect(statusCall.input).toEqual({ action: "status" });
  expect(statusCall.signal?.aborted).toBe(true);
  expect(importCall.input).toEqual({
    action: "start-import",
    feeds: ["bookmark"],
  });
  expect(importCall.signal).toBeUndefined();

  statusCall.reply.resolve({ status: CONNECTED_STATUS });
  importCall.reply.resolve({ status: CONNECTED_STATUS });
  await Promise.all([refresh, started, closed]);

  expect(calls.calls.map(({ input }) => input)).toEqual([
    { action: "status" },
    { action: "start-import", feeds: ["bookmark"] },
  ]);
  expect(page.failures).toEqual([]);
}, 30000);

it("does not cancel a returning X connect write when Settings closes", async () => {
  const page = await openPendingSettings({
    returnedFromX: true,
  });
  const call = await page.calls.next();

  expect(call.input).toMatchObject({ action: "connect" });
  expect(call.signal).toBeUndefined();

  const closed = page.logic.cleanup();
  call.reply.resolve({ status: CONNECTED_STATUS });
  await Promise.all([page.initialized, closed]);

  expect(page.calls.calls.map(({ input }) => input.action)).toEqual([
    "connect",
  ]);
  expect(page.failures).toEqual([]);
}, 30000);
