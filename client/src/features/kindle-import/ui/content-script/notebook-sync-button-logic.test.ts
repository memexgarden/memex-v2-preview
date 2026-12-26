import { Effect } from "effect";
import { expect, it, onTestFinished, vi } from "vitest";
import { createAppRuntimeConfig } from "@/features/core/live/create-app-runtime-config";
import { setupContentScriptTestServices } from "@/features/core/live/services/content-script/test-content-script-services";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { userSettingsWithKindle } from "../../logic/test-kindle-import-background-logic";
import { NotebookSyncButtonLogic } from "./notebook-sync-button-logic";

const LAST_SYNC = "2026-12-20T08:00:00.000Z";

async function setupNotebookSyncButton(options?: { notice?: string | null }) {
  const app = await setupSharedReadApp();
  vi.stubGlobal("chrome", {
    ...app.webExtAPIs,
    runtime: { ...app.webExtAPIs.runtime, id: "kindle-test-extension-id" },
  });
  await Effect.runPromise(
    app.storage.user.setUserSettings(
      app.first.user.id,
      userSettingsWithKindle({
        lastSyncAt: LAST_SYNC,
        status: "success",
        errorMessage: options?.notice ?? null,
      }),
    ),
  );
  const services = setupContentScriptTestServices({
    webExtAPIs: app.webExtAPIs,
    window,
    document,
    runtimeConfig: createAppRuntimeConfig(),
    bgModules: app.bgModules,
  });
  const bgModules = {
    errorHandling: app.bgModules.errorHandling,
    kindleImport: app.modules.kindleImport.remoteInterface,
  };
  const logic = new NotebookSyncButtonLogic({
    bgModules,
    browserWindow: window,
    document,
    initialInputs: {
      bridgeService: services.kindleImportBridge,
      lastSyncAt: LAST_SYNC,
      notice: options?.notice ?? null,
      status: "success",
      syncsPerDay: 4,
    },
  });
  onTestFinished(() => logic.cleanup());
  await logic.initialize();
  return { app, bgModules, logic };
}

it("keeps the saved notice, shows the notice of a sync that kept the last sync time and clears the earlier error", async () => {
  const { app, bgModules, logic } = await setupNotebookSyncButton({
    notice: "2 Kindle highlights have no matching book",
  });
  expect(logic.state.syncNotice).toBe(
    "2 Kindle highlights have no matching book",
  );

  const read = app.holdNext("user_profiles");
  logic.startSync();
  await read.reached;
  read.fail(new Error("No network"));

  await vi.waitFor(
    () => expect(logic.state.requestSyncError).toContain("No network"),
    { timeout: 10_000 },
  );

  await bgModules.kindleImport.updateSettings({
    status: "success",
    errorMessage: "1 Kindle highlight has no matching book",
  });

  await vi.waitFor(
    () =>
      expect(logic.state).toMatchObject({
        lastSyncAt: LAST_SYNC,
        syncStatus: "success",
        syncNotice: "1 Kindle highlight has no matching book",
        requestSyncError: null,
      }),
    { timeout: 10_000 },
  );

  await bgModules.kindleImport.updateSettings({
    status: "success",
    errorMessage: null,
  });
  await vi.waitFor(() => expect(logic.state.syncNotice).toBeNull(), {
    timeout: 10_000,
  });
}, 30_000);

it("reports a failed sync even after the content script stops", async () => {
  const { app, logic } = await setupNotebookSyncButton();

  const read = app.holdNext("user_profiles");
  logic.startSync();
  await read.reached;

  await logic.cleanup();
  read.fail(new Error("Sync failed after teardown"));

  await vi.waitFor(
    () =>
      expect(app.capturedErrors).toContainEqual(
        expect.objectContaining({
          type: "captureError",
          options: {
            context: "kindle-import:notebook-sync",
            errorClass: "yellow",
          },
        }),
      ),
    { timeout: 10_000 },
  );
  expect(logic.state.syncStatus).toBe("running");
}, 30_000);
