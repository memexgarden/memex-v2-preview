// @vitest-environment happy-dom
// @vitest-environment-options { "url": "https://read.amazon.com/notebook" }
import { expect, it, vi } from "vitest";
import { createAppRuntimeConfig } from "@/features/core/live/create-app-runtime-config";
import { setupContentScriptLogicTest } from "@/features/global-ui-state/ui/test-fixtures/content-script-harness";
import { setupKindleImportInContentScript } from "./content-script-kindle-import";

async function setup() {
  document.body.textContent = "Your notebook";
  const requested = Promise.withResolvers<void>();
  const status = Promise.withResolvers<{
    settings: {
      lastSyncAt: number | null;
      syncsPerDay: number;
      status?: string;
      errorMessage?: string;
    };
  }>();
  const { logic, services } = await setupContentScriptLogicTest({
    url: "https://read.amazon.com/notebook",
    initialize: false,
  });
  logic.plugins.settings.applyViewerBridgeSnapshot({
    settings: { featureFlags: { config: { kindleImport: true } } },
  } as never);
  const cleanups: (() => void | Promise<void>)[] = [];
  await setupKindleImportInContentScript({
    globalLogic: logic,
    runtimeConfig: { ...createAppRuntimeConfig(), isEmulator: true },
    webExtension: services.webExtension,
    kindleImport: {
      getStatus: () => {
        requested.resolve();
        return status.promise;
      },
    } as never,
    isDisposed: () => false,
    addCleanup: (cleanup) => cleanups.push(cleanup),
  });
  await requested.promise;
  return {
    logic,
    status,
    close: () => Promise.all(cleanups.map((cleanup) => cleanup())),
  };
}

it("shows the sync button after an earlier sync", async () => {
  const { logic, status, close } = await setup();
  status.resolve({ settings: { lastSyncAt: 5, syncsPerDay: 2 } });
  await vi.waitFor(() =>
    expect(logic.state.kindleImportNotebookSyncButton).toMatchObject({
      marketplaceDomain: "amazon.com",
      lastSyncAt: 5,
      syncsPerDay: 2,
    }),
  );
  await close();
});

it("shows the sync button with the notice after a first sync that saved only a part", async () => {
  const { logic, status, close } = await setup();
  const errorMessage = "1 Kindle highlight has no matching book";
  status.resolve({
    settings: {
      lastSyncAt: null,
      syncsPerDay: 2,
      status: "success",
      errorMessage,
    },
  });
  await vi.waitFor(() =>
    expect(logic.state.kindleImportNotebookSyncButton).toMatchObject({
      lastSyncAt: null,
      notice: errorMessage,
      status: "success",
    }),
  );
  expect(logic.state.kindleImportLoginCompleteOverlay).toBeFalsy();
  await close();
});

it("shows the state before the first sync when the status cannot load", async () => {
  const { logic, status, close } = await setup();
  status.reject(new Error("The background is not ready"));
  await vi.waitFor(() =>
    expect(logic.state.kindleImportLoginCompleteOverlay).toMatchObject({
      lastSyncAt: null,
    }),
  );
  await close();
});

it("shows nothing when the status arrives after the page UI closed", async () => {
  const { logic, status, close } = await setup();
  await close();
  status.resolve({ settings: { lastSyncAt: 5, syncsPerDay: 2 } });
  await new Promise((resolve) => setTimeout(resolve));
  expect(logic.state.kindleImportNotebookSyncButton).toBeUndefined();
  expect(logic.state.kindleImportLoginCompleteOverlay).toBeUndefined();
});
