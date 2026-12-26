import { expect, it, onTestFinished } from "vitest";
import { InitializationCancelledError } from "@app/common/features/core/logic/logic";
import { setupMobileAppTest } from "~/features/core/tests/setup";
import { TestErrorHandlingService } from "~/features/error-handling/services/test-error-handling-service";
import { SHELL_COLOR_THEME_STORAGE_KEY } from "../storage/shell-theme-storage";

async function holdThemeRead() {
  const { globalLogic, services, storage } = await setupMobileAppTest({});
  onTestFinished(() => globalLogic.cleanup());
  const errors = new TestErrorHandlingService();
  services.errorHandling = errors;
  const read = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  const get = storage.asyncStorage.getItem.bind(storage.asyncStorage);
  storage.asyncStorage.getItem = async (key) => {
    if (key !== SHELL_COLOR_THEME_STORAGE_KEY) return get(key);
    storage.asyncStorage.getItem = get;
    const value = await get(key);
    started.resolve();
    await read.promise;
    return value;
  };
  const loading = globalLogic.initialize();
  await started.promise;
  return { globalLogic, storage, read, loading, errors: errors.errors };
}

it("restarts with the stored theme while the previous read is still pending", async () => {
  const { globalLogic, storage, read, loading, errors } = await holdThemeRead();
  const cancelled = expect(loading).rejects.toBeInstanceOf(
    InitializationCancelledError,
  );
  await globalLogic.cleanup();
  await cancelled;
  await storage.shellTheme.setColorTheme("dark");
  await globalLogic.initialize();
  expect(globalLogic.state.colorTheme).toBe("dark");
  expect(globalLogic.state.loadState).toBe("success");
  expect(globalLogic.plugins.auth.state.nativeAuthSessionState).toBe("success");
  const restarted = globalLogic.state;
  read.reject(new Error("Obsolete theme read"));
  await expect(read.promise).rejects.toThrow("Obsolete theme read");
  expect(globalLogic.state).toBe(restarted);
  expect(errors).toEqual([]);
});

it("reports a current theme failure and lets startup finish", async () => {
  const { globalLogic, read, loading, errors } = await holdThemeRead();
  const error = new Error("Theme storage unavailable");
  read.reject(error);
  await loading;
  expect(globalLogic.state.hasLoadedStoredColorTheme).toBe(true);
  expect(globalLogic.state.storedColorThemeError).toBe(error.message);
  expect(globalLogic.state.loadError).toBe(error.message);
  expect(errors).toEqual([error]);
});

it("reports a native color scheme defect during startup", async () => {
  const { globalLogic, services, storage } = await setupMobileAppTest({});
  onTestFinished(() => globalLogic.cleanup());
  const errors = new TestErrorHandlingService();
  services.errorHandling = errors;
  await storage.shellTheme.setColorThemePreference("system");
  const error = new Error("Native color scheme unavailable");
  services.appLifecycle.getSystemColorScheme = () => {
    throw error;
  };

  await globalLogic.initialize();

  expect(errors.errors).toEqual([error]);
  expect(globalLogic.state.hasLoadedStoredColorTheme).toBe(true);
  expect(globalLogic.state.storedColorThemeState).toBe("error");
  expect(globalLogic.state.loadState).toBe("error");
});
