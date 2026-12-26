import type { UpdatesNativeStateChangeEvent } from "expo-updates";
import { expect, it, vi } from "vitest";
import { ExpoUpdatesService } from "./expo-updates-service";

const idle: UpdatesNativeStateChangeEvent["context"] = {
  isStartupProcedureRunning: false,
  isUpdateAvailable: false,
  isUpdatePending: false,
  isChecking: false,
  isDownloading: false,
  isRestarting: false,
  restartCount: 0,
  sequenceNumber: 0,
  downloadProgress: 0,
};

/** The Expo module, which replaces its state and then tells its listeners. */
function setupExpoUpdates() {
  const listeners = new Set<(event: UpdatesNativeStateChangeEvent) => void>();
  const unused = async (): Promise<never> => {
    throw new Error("This test does not change the update");
  };
  const updates = {
    isEnabled: true,
    isEmergencyLaunch: false,
    latestContext: idle,
    addUpdatesStateChangeListener: (
      listener: (event: UpdatesNativeStateChangeEvent) => void,
    ) => {
      listeners.add(listener);
      return { remove: () => void listeners.delete(listener) };
    },
    checkForUpdateAsync: unused,
    fetchUpdateAsync: unused,
    reloadAsync: unused,
  };
  return {
    service: new ExpoUpdatesService({ updates, isDevelopment: false }),
    change: (context: Partial<UpdatesNativeStateChangeEvent["context"]>) => {
      updates.latestContext = { ...idle, ...context };
      listeners.forEach((listener) =>
        listener({ context: updates.latestContext }),
      );
    },
  };
}

it("tells about each change of an update and stops on request", () => {
  const { service, change } = setupExpoUpdates();
  const listener = vi.fn();
  const stop = service.subscribeToSnapshot(listener);
  const before = service.getSnapshot();
  expect(before.availableUpdate).toBeUndefined();
  expect(service.getSnapshot()).toBe(before);

  const checkError = new Error("Offline");
  const rollback = { commitTime: "2026-12-01T00:00:00.000Z" };
  change({ isDownloading: true, rollback, checkError });
  expect(listener).toHaveBeenCalledOnce();
  expect(service.getSnapshot()).toMatchObject({
    isDownloading: true,
    availableUpdate: rollback,
    downloadedUpdate: rollback,
    checkError,
  });

  stop();
  change({ isUpdatePending: true });
  expect(listener).toHaveBeenCalledOnce();
  expect(service.getSnapshot()).toMatchObject({
    isUpdatePending: true,
    availableUpdate: undefined,
  });
});
