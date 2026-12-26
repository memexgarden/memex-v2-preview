import { describe, expect, it, onTestFinished, vi } from "vitest";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { buildMemexInstanceDiscovery } from "@app/common/features/self-hosting/utils/discovery";
import { InstanceSetupBackgroundLogic } from "~/features/self-hosting/logic/instance-setup-background-logic";
import { ExpoMobileInstanceService } from "~/features/self-hosting/services/expo-mobile-instance-service";
import { MobileInstanceStorage } from "~/features/self-hosting/storage/mobile-instance-storage";
import { MobileInstanceBackgroundLogic } from "~/features/welcome/logic/mobile-instance-background-logic";
import { setupTestServices } from "../tests/test-services";
import { InstanceRecoveryLogic } from "./instance-recovery-logic";

const SELECTED_MOBILE_ORIGIN_KEY = "memex-mobile-selected-origin:v1";

function readSelectedOrigin() {
  return AsyncStorage.getItem(SELECTED_MOBILE_ORIGIN_KEY);
}

function setupTest() {
  const services = setupTestServices();
  const selectedOrigin = new URL(
    services.nativeRuntime.getMobileWebAppUrl("/dashboard"),
  ).origin;
  const version = services.nativeRuntime.appVersion;
  const discovery = buildMemexInstanceDiscovery({
    publicOrigin: selectedOrigin,
    displayName: new URL(selectedOrigin).host,
    instanceId: crypto.randomUUID(),
    publishableKey: crypto.randomUUID(),
    serverVersion: version,
    minExtensionVersion: version,
    maxExtensionVersion: null,
    recommendedExtensionVersion: version,
    // Same official extension as the hosted discovery document.
    extensionIds: ["jafcdndekgfbdajgmkiogbjackacckdp"],
    capabilities: {},
  });
  const request = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async () => Response.json(discovery));
  const reload = vi
    .fn<(reason: string) => Promise<void>>()
    .mockResolvedValue(undefined);
  const storage = new MobileInstanceStorage({
    asyncStorage: AsyncStorage,
    getBootKeyStorage: () => AsyncStorage,
  });
  const instanceSetup = new InstanceSetupBackgroundLogic({
    createNativeRuntimeService: () => services.nativeRuntime,
    storage,
    service: new ExpoMobileInstanceService({ reloadAppAsync: reload }),
  });
  const background = new MobileInstanceBackgroundLogic({
    defaultOrigin: services.nativeRuntime.getNativeMobilePublicOrigin(),
    selectedOrigin,
    selectInstance: instanceSetup.remoteInterface.selectInstance,
  });
  const logic = new InstanceRecoveryLogic({
    failure: {
      status: "failed",
      errorMessage: "Mobile instance setup failed at startup",
      instance: background.remoteInterface.getInstance(),
      mobileInstance: background.remoteInterface,
      services,
    },
  });
  onTestFinished(async () => {
    await logic.cleanup();
    await background.cleanup();
    await instanceSetup.cleanup();
    request.mockRestore();
    await AsyncStorage.clear();
  });
  return {
    logic,
    storage,
    instanceSetup,
    selectedOrigin,
    reload,
    request,
    discovery,
    hideSplash: vi.spyOn(services.mobileSystemUI, "hideSplash"),
    captureError: vi.spyOn(services.errorHandling, "captureError"),
  };
}

describe("InstanceRecoveryLogic", () => {
  it("hides the splash without the app shell and retries the selected server", async () => {
    const { logic, hideSplash, reload, selectedOrigin, discovery } =
      setupTest();
    await logic.initialize();
    expect(hideSplash).toHaveBeenCalledOnce();

    await logic.retry();
    expect(reload).toHaveBeenCalledOnce();
    expect(await readSelectedOrigin()).toBe(selectedOrigin);
    const cached = await AsyncStorage.getItem(
      `memex-mobile-instance:v1:${selectedOrigin}`,
    );
    expect(JSON.parse(cached ?? "null")).toEqual(discovery);
    expect(logic.state.retryState).toBe("success");
  });

  it("uses cached discovery at startup but contacts the server again on retry", async () => {
    const { logic, instanceSetup, request, reload, selectedOrigin, discovery } =
      setupTest();
    expect(
      instanceSetup.resolveBundledMobileInstance(null).usesBundledConfig,
    ).toBe(true);
    await AsyncStorage.setItem(SELECTED_MOBILE_ORIGIN_KEY, selectedOrigin);
    await AsyncStorage.setItem(
      `memex-mobile-instance:v1:${selectedOrigin}`,
      JSON.stringify(discovery),
    );
    const startup = await instanceSetup.resolveStartupInstance(
      await readSelectedOrigin(),
    );
    expect(startup.instance.selectedOrigin).toBe(selectedOrigin);
    expect(request).not.toHaveBeenCalled();

    await logic.initialize();
    const error = new Error("Server unreachable");
    request.mockRejectedValueOnce(error);
    await logic.retry();
    expect(logic.state.retryError).toBe(error.message);
    expect(await readSelectedOrigin()).toBe(selectedOrigin);
    expect(reload).not.toHaveBeenCalled();
  });

  it("does not read the cache when startup begins after cleanup", async () => {
    const { instanceSetup, selectedOrigin, storage, request } = setupTest();
    const read = vi.spyOn(storage, "readMobileInstance");
    await instanceSetup.initialize();
    await instanceSetup.cleanup();
    await expect(
      instanceSetup.resolveStartupInstance(selectedOrigin),
    ).rejects.toBeDefined();
    expect(read).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  });

  it.each(["startup", "selection"] as const)(
    "only cancels startup discovery on cleanup (%s)",
    async (operation) => {
      const { instanceSetup, selectedOrigin, request, reload, discovery } =
        setupTest();
      await instanceSetup.initialize();
      const started = Promise.withResolvers<AbortSignal>();
      const response = Promise.withResolvers<Response>();
      request.mockImplementationOnce((_, options) => {
        const signal = options?.signal;
        if (!signal) throw new Error("Discovery requires a signal");
        started.resolve(signal);
        return response.promise;
      });
      const pending =
        operation === "startup"
          ? instanceSetup.resolveStartupInstance(selectedOrigin)
          : instanceSetup.remoteInterface.selectInstance(selectedOrigin);
      const outcome = Promise.allSettled([pending]);
      const transport = await started.promise;
      await instanceSetup.cleanup();
      // A finished request also ends its signal, so read it before the answer.
      const canceled = transport.aborted;
      response.resolve(Response.json(discovery));
      const [result] = await outcome;
      if (operation === "startup") {
        expect(canceled).toBe(true);
        expect(result.status).toBe("rejected");
        expect(
          await AsyncStorage.getItem(
            `memex-mobile-instance:v1:${selectedOrigin}`,
          ),
        ).toBeNull();
        expect(await readSelectedOrigin()).toBeNull();
        expect(reload).not.toHaveBeenCalled();
      } else {
        expect(canceled).toBe(false);
        expect(result.status).toBe("fulfilled");
        expect(await readSelectedOrigin()).toBe(selectedOrigin);
        expect(reload).toHaveBeenCalledOnce();
      }
    },
  );

  it("keeps recovery usable when the splash cannot be hidden", async () => {
    const { logic, hideSplash, captureError, reload, selectedOrigin } =
      setupTest();
    await AsyncStorage.setItem(SELECTED_MOBILE_ORIGIN_KEY, selectedOrigin);
    const error = new Error(
      "Failed to hide the splash screen for instance recovery",
    );
    hideSplash.mockRejectedValueOnce(error);
    await logic.initialize();
    expect(captureError).toHaveBeenCalledWith(
      error,
      expect.objectContaining({ errorClass: "yellow" }),
    );

    await logic.returnToDefaultInstance();
    expect(reload).toHaveBeenCalledOnce();
    expect(await readSelectedOrigin()).toBeNull();
    expect(logic.state.returnToDefaultInstanceState).toBe("success");
  });

  it("reports a pending splash failure after recovery restarts", async () => {
    const { logic, hideSplash, captureError } = setupTest();
    const splash = Promise.withResolvers<void>();
    hideSplash.mockReturnValueOnce(splash.promise);
    await logic.initialize();
    await logic.cleanup();
    await logic.initialize();
    const restarted = logic.state;

    const error = new Error(
      "Failed to hide the splash screen for instance recovery",
    );
    splash.reject(error);
    await vi.waitFor(() =>
      expect(captureError).toHaveBeenCalledWith(
        error,
        expect.objectContaining({ errorClass: "yellow" }),
      ),
    );
    expect(logic.state).toBe(restarted);
  });

  it("keeps a submitted default selection alive across a new retry", async () => {
    const { logic, reload, captureError, selectedOrigin } = setupTest();
    await AsyncStorage.setItem(SELECTED_MOBILE_ORIGIN_KEY, selectedOrigin);
    await logic.initialize();
    const selection = Promise.withResolvers<void>();
    reload.mockReturnValueOnce(selection.promise);
    const pending = logic.returnToDefaultInstance();
    await logic.cleanup();
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
    expect(await readSelectedOrigin()).toBeNull();
    await logic.initialize();
    await logic.retry();
    expect(logic.state.retryState).toBe("success");
    expect(reload).toHaveBeenCalledTimes(2);
    expect(await readSelectedOrigin()).toBe(selectedOrigin);
    const restarted = logic.state;

    const error = new Error("Reload failed");
    selection.reject(error);
    await pending;
    expect(captureError).toHaveBeenCalledExactlyOnceWith(
      error,
      expect.objectContaining({ errorClass: "red" }),
    );
    expect(logic.state).toBe(restarted);
    expect(await readSelectedOrigin()).toBe(selectedOrigin);
  });

  it("reports a late retry failure without changing the closed screen", async () => {
    const { logic, request, discovery, reload, captureError, selectedOrigin } =
      setupTest();
    await logic.initialize();
    const response = Promise.withResolvers<Response>();
    request.mockReturnValueOnce(response.promise);
    const selection = Promise.withResolvers<void>();
    reload.mockReturnValueOnce(selection.promise);
    const retry = logic.retry();
    expect(logic.state.retryState).toBe("running");
    await logic.cleanup();
    const closed = logic.state;
    expect(await readSelectedOrigin()).toBeNull();
    response.resolve(Response.json(discovery));
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
    expect(await readSelectedOrigin()).toBe(selectedOrigin);

    const error = new Error("Reload failed");
    selection.reject(error);
    await retry;
    expect(captureError).toHaveBeenCalledWith(
      error,
      expect.objectContaining({ errorClass: "red" }),
    );
    expect(logic.state).toBe(closed);
  });

  it("reports each failure and clears the previous action's error when switching actions", async () => {
    const { logic, request, reload, captureError, selectedOrigin } =
      setupTest();
    await logic.initialize();
    const retryError = new Error("Server unreachable");
    const defaultError = new Error("Reload failed");
    request.mockRejectedValueOnce(retryError);
    reload.mockRejectedValueOnce(defaultError);

    await logic.retry();
    expect(reload).not.toHaveBeenCalled();
    expect(await readSelectedOrigin()).toBeNull();
    expect(logic.state).toMatchObject({
      retryState: "error",
      retryError: retryError.message,
    });
    expect(captureError).toHaveBeenCalledWith(
      retryError,
      expect.objectContaining({ errorClass: "red" }),
    );

    await logic.returnToDefaultInstance();
    expect(logic.state).toMatchObject({
      retryError: null,
      returnToDefaultInstanceState: "error",
      returnToDefaultInstanceError: defaultError.message,
    });
    expect(captureError).toHaveBeenCalledWith(
      defaultError,
      expect.objectContaining({ errorClass: "red" }),
    );

    await logic.retry();
    expect(await readSelectedOrigin()).toBe(selectedOrigin);
    expect(logic.state).toMatchObject({
      retryState: "success",
      retryError: null,
      returnToDefaultInstanceError: null,
    });
  });
});
