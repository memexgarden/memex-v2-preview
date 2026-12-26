// @vitest-environment happy-dom
import { expect, it, onTestFinished, vi } from "vitest";
import { SETTINGS_CONFIG } from "@app/common/features/users/types";
import type { KindleImportSettings } from "@app/common/features/books/types";
import type { KindleImportBackgroundEvent } from "../../logic/types";
import { NotebookSyncButtonLogic } from "./notebook-sync-button-logic";

const LAST_SYNC = "2026-12-20T08:00:00.000Z";

it("keeps the saved notice, shows the notice of a sync that kept the last sync time and clears the earlier error", async () => {
  const listeners = new Set<(event: KindleImportBackgroundEvent) => void>();
  const settings: KindleImportSettings = {
    ...SETTINGS_CONFIG.kindleImport.config,
    lastSyncAt: LAST_SYNC,
    status: "success",
  };
  const manualSync = vi.fn().mockRejectedValueOnce(new Error("No network"));
  const bgModules = {
    errorHandling: { events: { emitDetached: vi.fn() } },
    kindleImport: {
      manualSync,
      events: {
        listen: (listener: (event: KindleImportBackgroundEvent) => void) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      },
    },
  };
  const logic = new NotebookSyncButtonLogic({
    bgModules,
    browserWindow: window,
    document,
    initialInputs: {
      bridgeService: { canUseDirectExtensionRuntime: () => true },
      lastSyncAt: LAST_SYNC,
      notice: "2 Kindle highlights have no matching book",
      status: "success",
      syncsPerDay: 4,
    },
  } as unknown as ConstructorParameters<typeof NotebookSyncButtonLogic>[0]);
  onTestFinished(() => logic.cleanup());
  await logic.initialize();
  expect(logic.state.syncNotice).toBe(
    "2 Kindle highlights have no matching book",
  );
  logic.startSync();
  await vi.waitFor(() =>
    expect(logic.state.requestSyncError).toBe("No network"),
  );
  const send = (errorMessage: string | null) =>
    listeners.forEach((listener) =>
      listener({
        type: "statusChanged",
        state: {
          isSyncing: false,
          needsReauth: false,
          settings: { ...settings, errorMessage },
        },
      }),
    );

  send("1 Kindle highlight has no matching book");

  expect(logic.state).toMatchObject({
    lastSyncAt: LAST_SYNC,
    syncStatus: "success",
    syncNotice: "1 Kindle highlight has no matching book",
    requestSyncError: null,
  });
  send(null);
  expect(logic.state.syncNotice).toBeNull();
});

it("reports a failed sync even after the content script stops", async () => {
  const pending = Promise.withResolvers<never>();
  const emitDetached = vi.fn();
  const bgModules = {
    errorHandling: { events: { emitDetached } },
    kindleImport: {
      manualSync: vi.fn(() => pending.promise),
      events: { listen: () => () => undefined },
    },
  };
  const logic = new NotebookSyncButtonLogic({
    bgModules,
    browserWindow: window,
    document,
    initialInputs: {
      bridgeService: { canUseDirectExtensionRuntime: () => true },
      lastSyncAt: LAST_SYNC,
      status: "success",
      syncsPerDay: 4,
    },
  } as unknown as ConstructorParameters<typeof NotebookSyncButtonLogic>[0]);
  await logic.initialize();

  logic.startSync();
  await logic.cleanup();
  const error = new Error("Sync failed after teardown");
  pending.reject(error);

  await vi.waitFor(() =>
    expect(emitDetached).toHaveBeenCalledWith({
      type: "captureError",
      error,
      options: {
        context: "kindle-import:notebook-sync",
        errorClass: "yellow",
      },
    }),
  );
  expect(logic.state.syncStatus).toBe("running");
});
