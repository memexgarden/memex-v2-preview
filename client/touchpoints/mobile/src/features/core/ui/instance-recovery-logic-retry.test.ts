import { describe, expect, it, onTestFinished, vi } from "vitest";
import { MobileInstanceBackgroundLogic } from "~/features/welcome/logic/mobile-instance-background-logic";
import { setupTestServices } from "../tests/test-services";
import { InstanceRecoveryLogic } from "./instance-recovery-logic";

function setupTest() {
  const services = setupTestServices();
  const selectedOrigin = new URL(
    services.nativeRuntime.getMobileWebAppUrl("/dashboard"),
  ).origin;
  const selectInstance = vi
    .fn<(origin: string | null) => Promise<void>>()
    .mockResolvedValue(undefined);
  const background = new MobileInstanceBackgroundLogic({
    defaultOrigin: services.nativeRuntime.getNativeMobilePublicOrigin(),
    selectedOrigin,
    selectInstance,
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
  });
  return {
    logic,
    selectedOrigin,
    selectInstance,
    hideSplash: vi.spyOn(services.mobileSystemUI, "hideSplash"),
    captureError: vi.spyOn(services.errorHandling, "captureError"),
  };
}

describe("InstanceRecoveryLogic", () => {
  it("hides the splash without the app shell and retries the selected server", async () => {
    const { logic, hideSplash, selectInstance, selectedOrigin } = setupTest();
    await logic.initialize();
    expect(hideSplash).toHaveBeenCalledOnce();

    await logic.retry();
    expect(selectInstance).toHaveBeenCalledWith(selectedOrigin);
    expect(logic.state.retryState).toBe("success");
  });

  it("keeps recovery usable when the splash cannot be hidden", async () => {
    const { logic, hideSplash, captureError, selectInstance } = setupTest();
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
    expect(selectInstance).toHaveBeenCalledWith(null);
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
    const { logic, selectInstance, captureError } = setupTest();
    await logic.initialize();
    const selection = Promise.withResolvers<void>();
    selectInstance.mockReturnValueOnce(selection.promise);
    const pending = logic.returnToDefaultInstance();
    expect(selectInstance).toHaveBeenCalledWith(null);
    await logic.cleanup();
    await logic.initialize();
    await logic.retry();
    expect(logic.state.retryState).toBe("success");
    const restarted = logic.state;

    const error = new Error("Reload failed");
    selection.reject(error);
    await pending;
    expect(captureError).toHaveBeenCalledExactlyOnceWith(
      error,
      expect.objectContaining({ errorClass: "red" }),
    );
    expect(logic.state).toBe(restarted);
  });

  it("reports a late retry failure without changing the closed screen", async () => {
    const { logic, selectInstance, captureError } = setupTest();
    await logic.initialize();
    const selection = Promise.withResolvers<void>();
    selectInstance.mockReturnValueOnce(selection.promise);
    const retry = logic.retry();
    expect(logic.state.retryState).toBe("running");
    await logic.cleanup();
    const closed = logic.state;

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
    const { logic, selectInstance, captureError } = setupTest();
    await logic.initialize();
    const retryError = new Error("Server unreachable");
    const defaultError = new Error("Reload failed");
    selectInstance
      .mockRejectedValueOnce(retryError)
      .mockRejectedValueOnce(defaultError);

    await logic.retry();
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
    expect(logic.state).toMatchObject({
      retryState: "success",
      retryError: null,
      returnToDefaultInstanceError: null,
    });
  });
});
