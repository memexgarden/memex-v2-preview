// @vitest-environment jsdom
// @vitest-environment-options {"url": "https://www.tiktok.com/foryou"}
import { Cause, Effect, Exit } from "effect";
import { afterEach, expect, it, vi } from "vitest";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { setupMockChrome } from "@/features/app-runtime/utils/mock-chrome";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import { DEFAULT_UI_THEME_PREFERENCE } from "@/features/ui-theme/utils/ui-theme-bootstrap";
import { createRpcClient } from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { WebExtensionRpcTransport } from "@/features/web-extension-rpc/utils/transports/web-extension";
import {
  configure,
  disposeBackendProfileRuntime,
  HOSTED_ORIGIN,
} from "@/features/self-hosting/utils/extension/test-backend-profile-runtime";
import { installFakeChromeRuntime } from "@/features/web-extension-rpc/utils/test-fixtures/chrome-ports";
import { main } from "./content-script-shared";
import { loadStoredThemePreference } from "./content-script-stored-theme";

afterEach(disposeBackendProfileRuntime);

function setupExtension() {
  configure();
  vi.stubEnv("VITE_MEMEX_PUBLISHABLE_KEY", "mx_publishable_cloud");
  const browser = setupMockChrome({
    tabId: 1,
    memoryOnly: true,
    baseUrl: HOSTED_ORIGIN,
  });
  const { runtime, connections } = installFakeChromeRuntime();
  Object.assign(browser.runtime, runtime);
  vi.stubGlobal("chrome", browser);
  const host = globalThis as Partial<Record<"__memex_cleanup", () => void>>;
  return { connections, host };
}

it("releases startup on unload before the theme reply arrives", async () => {
  const { connections, host } = setupExtension();
  const startup = main({
    mountUi() {
      throw new Error("Mounted after unload");
    },
  });
  const cancelProfileWait = host.__memex_cleanup;
  try {
    await vi.waitFor(() =>
      expect(connections[0]?.requests[0]).toMatchObject({
        moduleName: "settings",
        methodName: "getLocalSetting",
      }),
    );
    cancelProfileWait?.();
    expect(connections[0].isClosed()).toBe(false);
    host.__memex_cleanup?.();
    expect(
      await Promise.race([
        startup.then(() => true),
        new Promise((resolve) => setTimeout(resolve, 0)),
      ]),
    ).toBe(true);
    expect(connections[0].isClosed()).toBe(true);
    expect(connections).toHaveLength(1);
  } finally {
    host.__memex_cleanup?.();
    for (const port of connections) {
      if (!port.isClosed()) port.sendFromServer({ result: undefined });
    }
    await startup;
  }
});

it("can unload while the extension loads its profile", async () => {
  const { connections, host } = setupExtension();
  const startup = main({
    mountUi() {
      throw new Error("Mounted after unload");
    },
  });
  expect(host.__memex_cleanup).toBeTypeOf("function");
  host.__memex_cleanup?.();
  await startup;
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(host.__memex_cleanup).toBeUndefined();
  expect(connections).toHaveLength(0);
});

function startThemeRead() {
  const { connections } = installFakeChromeRuntime();
  const logger = new MemoryLoggerService();
  const controller = new AbortController();
  const { signal } = controller;
  const client = createRpcClient<BackgroundModuleRemoteInterfaces>(
    new WebExtensionRpcTransport({}),
  );
  const read = Effect.runPromiseExit(
    loadStoredThemePreference({
      settings: client({ signal }).settings,
      logger,
    }),
    { signal },
  );
  return { controller, read, logger, port: connections[0] };
}

it("logs an active theme read failure and uses the default", async () => {
  const { port, logger, read } = startThemeRead();
  port.closeFromServer();
  expect(await read).toEqual(Exit.succeed(DEFAULT_UI_THEME_PREFERENCE));
  expect(logger.entries).toMatchObject([
    { level: "error", fields: { error: expect.any(Error) } },
  ]);
});

it("interrupts a cancelled theme read without logging or choosing a theme", async () => {
  const { controller, read, logger, port } = startThemeRead();
  controller.abort();
  const result = await read;
  expect(Exit.isFailure(result) && Cause.hasInterruptsOnly(result.cause)).toBe(
    true,
  );
  expect(logger.entries).toEqual([]);
  expect(port.isClosed()).toBe(true);
});
