import { InitializationCancelledError } from "@app/common/features/core/logic/logic";
import { expect, it, onTestFinished, vi } from "vitest";
import { NativeAppLinkService } from "../services/native-app-link-service";
import { MobileAppLinkLogic } from "./mobile-app-link-logic";

function setupLaunch() {
  const initial = Promise.withResolvers<string | null>();
  const listeners = new Set<(event: { url: string }) => void>();
  const captureError = vi.fn();
  const reading = Promise.withResolvers<void>();
  const getInitialURL = vi.fn(() => {
    reading.resolve();
    return initial.promise;
  });
  const appLinks = new NativeAppLinkService({
    platform: "ios",
    shareIntentModule: null,
    shareExtensionKey: "",
    linking: {
      getInitialURL,
      createURL: (path) => "memex://" + path,
      addEventListener: (_, listener) => {
        listeners.add(listener);
        return { remove: () => listeners.delete(listener) };
      },
    },
  });
  const logic = new MobileAppLinkLogic({
    appLinks,
    errorHandling: { captureError },
  });
  onTestFinished(() => logic.cleanup());
  return { logic, initial, listeners, getInitialURL, captureError, reading };
}

it("keeps a link received while the operating system reads the launch link", async () => {
  const { logic, initial, listeners, reading } = setupLaunch();
  const started = logic.initialize();
  await reading.promise;
  for (const listener of listeners) listener({ url: "memex:///?source=share" });
  initial.resolve("memex:///?source=launch");
  await started;
  expect(logic.state.searchParams.source).toBe("share");
  await logic.cleanup();
  expect(listeners.size).toBe(0);
});

it("releases the launch read on cleanup and ignores the obsolete failure", async () => {
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const { logic, initial, getInitialURL, captureError, reading } =
    setupLaunch();
  const started = logic.initialize();
  await reading.promise;
  const cancelled = expect(started).rejects.toBeInstanceOf(
    InitializationCancelledError,
  );
  let cleanedUp = false;
  const cleanup = logic.cleanup().then(() => {
    cleanedUp = true;
  });
  // Neither the OS response nor the native launch timeout has fired.
  await vi.advanceTimersByTimeAsync(0);
  try {
    expect(cleanedUp).toBe(true);
  } finally {
    if (!cleanedUp) initial.resolve(null);
    await cleanup;
    await cancelled;
  }
  getInitialURL.mockResolvedValueOnce("memex:///?source=restart");
  await logic.initialize();
  expect(logic.state.searchParams.source).toBe("restart");
  initial.reject(new Error("Obsolete launch"));
  await expect(initial.promise).rejects.toThrow("Obsolete launch");
  expect(captureError).not.toHaveBeenCalled();
  expect(logic.state.resolveInitialLinkState).toBe("success");
});
