// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { setupSettingsBackgroundLogic } from "@/features/settings/logic/test-settings-background-logic";
import { OptionsPageLogic } from "./options-page-logic";

async function createLogic({ failedReads }: { failedReads: number }) {
  const settings = setupSettingsBackgroundLogic();
  await settings.logic.setLocalSetting("ui-theme", "dark");
  for (let i = 0; i < failedReads; i += 1) {
    settings.readLocalStorage.mockRejectedValueOnce(
      new Error("browser storage is not ready"),
    );
  }
  const logic = new OptionsPageLogic({
    logger: new MemoryLoggerService(),
    bgModules: { settings: settings.logic },
  } as never);
  return { logic, readLocalStorage: settings.readLocalStorage };
}

describe("OptionsPageLogic theme", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("tries again until the stored theme can be read", async () => {
    const { logic } = await createLogic({ failedReads: 2 });
    await logic.initialize();
    await vi.advanceTimersByTimeAsync(199);
    expect(logic.state.initialTheme).toBeNull();
    await vi.advanceTimersByTimeAsync(1);

    expect(logic.state.initialTheme).toBe("dark");
    await logic.cleanup();
  });

  it("uses the default theme after five failed reads", async () => {
    vi.spyOn(window, "matchMedia").mockReturnValue({
      matches: false,
    } as MediaQueryList);
    const { logic } = await createLogic({ failedReads: 5 });
    await logic.initialize();
    await vi.advanceTimersByTimeAsync(499);
    expect(logic.state.initialTheme).toBeNull();
    await vi.advanceTimersByTimeAsync(1);

    expect(logic.state.initialTheme).toBe("light");
    await logic.cleanup();
    vi.restoreAllMocks();
  });

  it("stops the reads when the page closes", async () => {
    const { logic, readLocalStorage } = await createLogic({ failedReads: 5 });
    await logic.initialize();
    await vi.advanceTimersByTimeAsync(0);
    await logic.cleanup();
    await vi.advanceTimersByTimeAsync(1_000);

    expect(readLocalStorage).toHaveBeenCalledTimes(1);
  });
});

describe("OptionsPageLogic permission", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    window.history.replaceState(null, "", "/");
  });

  async function openPermissionPage(options: {
    request: () => Promise<boolean>;
    onGranted?: () => Promise<void>;
  }) {
    window.history.replaceState(null, "", "/?request_auto_update=true");
    const settings = setupSettingsBackgroundLogic();
    await settings.logic.setLocalSetting("ui-theme", "dark");
    const executeScript = vi.fn(async () => []);
    vi.stubGlobal("chrome", {
      permissions: { request: options.request },
      tabs: { query: async () => [{ id: 7, windowId: 2 }] },
      windows: { getCurrent: async () => ({ id: 1 }) },
      scripting: { executeScript },
    });
    const close = vi.spyOn(window, "close").mockReturnValue();
    const logger = new MemoryLoggerService();
    const logic = new OptionsPageLogic({
      logger,
      bgModules: {
        settings: settings.logic,
        onboarding: {
          onAutoUpdatePermissionGranted:
            options.onGranted ?? (async () => undefined),
        },
      },
    } as never);
    await logic.initialize();
    return { logic, logger, close, executeScript };
  }

  it("loads the page script and closes after the grant", async () => {
    const { logic, close, executeScript } = await openPermissionPage({
      request: async () => true,
    });
    await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
    expect(executeScript).toHaveBeenCalledWith({
      target: { tabId: 7 },
      files: ["content-script.js"],
    });
    await logic.cleanup();
  });

  it("keeps the window open when the page closed during the request", async () => {
    const request = Promise.withResolvers<boolean>();
    const { logic, close, executeScript } = await openPermissionPage({
      request: () => request.promise,
    });

    await logic.cleanup();
    request.resolve(true);
    await vi.waitFor(() => expect(executeScript).toHaveBeenCalledOnce());
    await new Promise((done) => setTimeout(done));

    expect(close).not.toHaveBeenCalled();
  });

  it.each([
    {
      name: "the browser refuses the request",
      error: new Error("No user gesture"),
      request: (error: Error) => Promise.reject(error),
      onGranted: undefined,
    },
    {
      name: "the update of the open tabs fails",
      error: new Error("The background is gone"),
      request: async () => true,
      onGranted: (error: Error) => Promise.reject(error),
    },
  ])("logs the cause when $name", async ({ error, request, onGranted }) => {
    const { logic, logger } = await openPermissionPage({
      request: () => request(error),
      onGranted: onGranted && (() => onGranted(error)),
    });
    await vi.waitFor(() =>
      expect(logic.state.isPermissionProcessing).toBe(false),
    );
    expect(logic.state.autoAttemptFailed).toBe(true);
    expect(JSON.stringify(logger)).toContain("Failed to grant");
    await logic.cleanup();
  });

  it("ignores a denied permission from before a page restart", async () => {
    const firstRequest = Promise.withResolvers<boolean>();
    const secondRequest = Promise.withResolvers<boolean>();
    const request = vi
      .fn<() => Promise<boolean>>()
      .mockReturnValueOnce(firstRequest.promise)
      .mockReturnValueOnce(secondRequest.promise);
    const { logic } = await openPermissionPage({ request });

    await logic.cleanup();
    await logic.initialize();
    expect(logic.state.isPermissionProcessing).toBe(true);
    expect(logic.state.autoAttemptFailed).toBe(false);

    firstRequest.resolve(false);
    await new Promise((done) => setTimeout(done));

    expect(logic.state.isPermissionProcessing).toBe(true);
    expect(logic.state.autoAttemptFailed).toBe(false);
    await logic.cleanup();
  });

  it.each([
    {
      name: "the permission request rejects",
      error: new Error("No user gesture"),
      settle: (
        error: Error,
        firstRequest: PromiseWithResolvers<boolean>,
        _firstOnGranted: PromiseWithResolvers<void>,
      ) => firstRequest.reject(error),
    },
    {
      name: "the onboarding write rejects",
      error: new Error("The background is gone"),
      settle: (
        error: Error,
        firstRequest: PromiseWithResolvers<boolean>,
        firstOnGranted: PromiseWithResolvers<void>,
      ) => {
        firstRequest.resolve(true);
        firstOnGranted.reject(error);
      },
    },
  ])(
    "logs an obsolete failure without overwriting restarted UI state when $name",
    async ({ error, settle }) => {
      const firstRequest = Promise.withResolvers<boolean>();
      const secondRequest = Promise.withResolvers<boolean>();
      const firstOnGranted = Promise.withResolvers<void>();
      const request = vi
        .fn<() => Promise<boolean>>()
        .mockReturnValueOnce(firstRequest.promise)
        .mockReturnValueOnce(secondRequest.promise);
      const onGranted = vi
        .fn<() => Promise<void>>()
        .mockReturnValueOnce(firstOnGranted.promise);
      const { logic, logger } = await openPermissionPage({
        request,
        onGranted,
      });

      await logic.cleanup();
      await logic.initialize();
      expect(logic.state.isPermissionProcessing).toBe(true);
      expect(logic.state.autoAttemptFailed).toBe(false);

      settle(error, firstRequest, firstOnGranted);
      await vi.waitFor(() =>
        expect(logger.entries).toContainEqual({
          level: "error",
          message: "Failed to grant the page permission",
          fields: { error },
        }),
      );
      await new Promise((done) => setTimeout(done));

      expect(logic.state.isPermissionProcessing).toBe(true);
      expect(logic.state.autoAttemptFailed).toBe(false);
      await logic.cleanup();
    },
  );

  it("finishes onboarding and reinjection without closing a restarted page", async () => {
    const firstRequest = Promise.withResolvers<boolean>();
    const secondRequest = Promise.withResolvers<boolean>();
    const request = vi
      .fn<() => Promise<boolean>>()
      .mockReturnValueOnce(firstRequest.promise)
      .mockReturnValueOnce(secondRequest.promise);
    const onGranted = vi.fn(async () => undefined);
    const { logic, close, executeScript } = await openPermissionPage({
      request,
      onGranted,
    });

    await logic.cleanup();
    await logic.initialize();

    firstRequest.resolve(true);
    await vi.waitFor(() => expect(executeScript).toHaveBeenCalledOnce());
    await new Promise((done) => setTimeout(done));

    expect(onGranted).toHaveBeenCalledOnce();
    expect(close).not.toHaveBeenCalled();
    expect(logic.state.isPermissionProcessing).toBe(true);
    expect(logic.state.autoAttemptFailed).toBe(false);
    await logic.cleanup();
  });
});
