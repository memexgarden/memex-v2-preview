import { expect, it, onTestFinished, vi } from "vitest";
import { setupTestServices } from "~/features/core/tests/test-services";
import { openCache } from "~/features/mobile-content-script-cache/logic/test-fixtures/content-script-cache-harness";
import { MobileAppUpdateLogic } from "./mobile-app-update-logic";

function setupUpdate(isUpdateAvailable: boolean) {
  const services = setupTestServices();
  const { cache, unsubscribe } = openCache();
  const download = Promise.withResolvers<{ isNew: boolean }>();
  const fetchUpdate = vi.fn(() => download.promise);
  const reload = vi.fn(async () => {});
  services.expoUpdates = {
    ...services.expoUpdates,
    isAvailable: () => true,
    fetchUpdate,
    reload,
  };
  const capture = vi.spyOn(services.errorHandling, "captureError");
  const logic = new MobileAppUpdateLogic({
    services,
    initialInputs: {
      background: { mobileContentScriptCache: cache },
      updates: {
        isStartupProcedureRunning: false,
        isUpdateAvailable,
        isUpdatePending: false,
        isChecking: false,
        isDownloading: false,
        lastCheckForUpdateTimeSinceRestart: new Date(),
      },
      isPresentationReady: true,
      mobileShellBackground: "white",
      updateSpinnerColor: "black",
      systemColorScheme: null,
      onSystemColorSchemeChanged: () => {},
    },
  });
  onTestFinished(async () => {
    unsubscribe();
    await logic.cleanup();
  });
  return { logic, download, fetchUpdate, reload, capture, services };
}

it("reports a download failure even after closing the update screen", async () => {
  const { logic, download, fetchUpdate, capture, reload } = setupUpdate(true);
  await logic.initialize();
  expect(fetchUpdate).toHaveBeenCalledOnce();
  await logic.cleanup();
  const closed = logic.state;
  const error = new Error("Download failed");
  download.reject(error);
  await vi.waitFor(() =>
    expect(capture).toHaveBeenCalledWith(
      error,
      expect.objectContaining({ errorClass: "yellow" }),
    ),
  );
  expect(logic.state).toBe(closed);
  expect(reload).not.toHaveBeenCalled();
});

it("offers a completed download for reload while the screen is open", async () => {
  const { logic, download, reload } = setupUpdate(true);
  await logic.initialize();
  download.resolve({ isNew: true });
  await vi.waitFor(() => expect(logic.state.fetchUpdateState).toBe("success"));
  expect(logic.state.hasManualDownloadedUpdate).toBe(true);
  logic.reloadFetchedUpdate();
  expect(reload).toHaveBeenCalledOnce();
});

it.each([true, false])(
  "honors a requested reload only on the active screen (closed: %s)",
  async (closed) => {
    vi.useFakeTimers();
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const { logic, download, fetchUpdate, reload } = setupUpdate(true);
    // The startup fetch found no new bundle. The user asks to retry and reload.
    fetchUpdate.mockResolvedValueOnce({ isNew: false });
    await logic.initialize();
    await vi.advanceTimersByTimeAsync(0);
    expect(logic.state.fetchUpdateState).toBe("success");
    logic.reloadFetchedUpdate();
    expect(fetchUpdate).toHaveBeenCalledTimes(2);
    expect(logic.state.shouldReloadWhenUpdatePending).toBe(true);
    if (closed) await logic.cleanup();
    const beforeCompletion = logic.state;
    download.resolve({ isNew: true });
    await vi.advanceTimersByTimeAsync(0);
    if (closed) {
      expect(logic.state).toBe(beforeCompletion);
      expect(reload).not.toHaveBeenCalled();
    } else {
      expect(reload).toHaveBeenCalledOnce();
    }
  },
);

it("opens the store only once and reports a late failure", async () => {
  const { logic, capture, services } = setupUpdate(false);
  const store = Promise.withResolvers<void>();
  const storeUrl = "https://apps.apple.com/";
  vi.spyOn(services.nativeAppUpdate, "checkForUpdate").mockResolvedValue({
    status: "available",
    platform: "ios",
    currentVersion: "1",
    latestVersion: "2",
    storeUrl,
  });
  const open = vi
    .spyOn(services.nativeLinking, "openUrl")
    .mockReturnValue(store.promise);
  await logic.initialize();
  await vi.waitFor(() =>
    expect(logic.state.nativeAppUpdate?.storeUrl).toBe(storeUrl),
  );
  logic.openNativeAppUpdateStore();
  logic.openNativeAppUpdateStore();
  expect(open).toHaveBeenCalledExactlyOnceWith(storeUrl);
  await logic.cleanup();
  const error = new Error("Store unavailable");
  store.reject(error);
  await vi.waitFor(() =>
    expect(capture).toHaveBeenCalledWith(
      error,
      expect.objectContaining({ errorClass: "yellow" }),
    ),
  );
});
