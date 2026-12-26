import type * as ExpoUpdates from "expo-updates";
import { expect, it, vi } from "vitest";
import { ExpoUpdatesService } from "./expo-updates-service";

const idle = {
  isStartupProcedureRunning: false,
  isUpdateAvailable: false,
  isUpdatePending: false,
  isChecking: false,
  isDownloading: false,
};

/** The Expo module, which replaces its state and then tells its listeners. */
function setupExpoUpdates() {
  const listeners = new Set<() => void>();
  const updates = {
    latestContext: idle as Partial<typeof ExpoUpdates.latestContext>,
    addUpdatesStateChangeListener: (listener: () => void) => {
      listeners.add(listener);
      return { remove: () => listeners.delete(listener) };
    },
  };
  return {
    service: new ExpoUpdatesService({
      updates: updates as unknown as typeof ExpoUpdates,
      isDevelopment: false,
    }),
    change: (context: Partial<typeof ExpoUpdates.latestContext>) => {
      updates.latestContext = { ...idle, ...context };
      listeners.forEach((listener) => listener());
    },
  };
}

it("tells about each change of an update and stops on request", () => {
  const { service, change } = setupExpoUpdates();
  const listener = vi.fn();
  const stop = service.subscribeToSnapshot(listener);
  const before = service.getSnapshot();
  expect(before).toMatchObject({ ...idle, availableUpdate: undefined });
  expect(service.getSnapshot()).toBe(before);

  const checkError = new Error("Offline");
  const manifest = { id: "update-1" } as never;
  change({ isDownloading: true, latestManifest: manifest, checkError });
  expect(listener).toHaveBeenCalledOnce();
  expect(service.getSnapshot()).toMatchObject({
    isDownloading: true,
    availableUpdate: manifest,
    downloadedUpdate: undefined,
    checkError,
  });

  stop();
  change({ isUpdatePending: true, downloadedManifest: manifest });
  expect(listener).toHaveBeenCalledOnce();
  expect(service.getSnapshot()).toMatchObject({
    isUpdatePending: true,
    downloadedUpdate: manifest,
  });
});
