// @vitest-environment jsdom
// @vitest-environment-options {"url": "https://www.tiktok.com/foryou"}
import { expect, it, vi } from "vitest";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import { setupMockChrome } from "@/features/app-runtime/utils/mock-chrome";
import { createPageStateAccountReader } from "@/features/core/utils/save-account";
import { createAppRuntimeConfig } from "../../create-app-runtime-config";
import { setupContentScriptServicesWithLazySiteLogic } from "./lazy-site-services";

function setup() {
  const runtimeConfig = createAppRuntimeConfig();
  const emitDetached = vi.fn();
  const services = setupContentScriptServicesWithLazySiteLogic({
    window,
    document,
    webExtAPIs: setupMockChrome({
      tabId: 1,
      baseUrl: runtimeConfig.publicOrigin,
    }),
    bgModules: {
      errorHandling: { events: { emitDetached } },
    } as unknown as BackgroundModuleRemoteInterfaces,
    runtimeConfig,
    readSaveAccount: createPageStateAccountReader(() => null),
  });
  return { services, emitDetached };
}

/** Opens the context menu of a video and returns the Memex items in it. */
async function openMenu(): Promise<number> {
  const menu = document.createElement("div");
  menu.className = "TUXPopover-content context-menu TUXMenu";
  document.body.append(menu);
  await new Promise((resolve) => setTimeout(resolve, 0));
  return menu.querySelectorAll(".memex-tiktok-save-menu-item").length;
}

it("loads only the logic of the current site and stops it with the rest", async () => {
  const { services, emitDetached } = setup();
  await services.siteLogics.initialize();
  await vi.waitFor(() => expect(services.tiktok).toBeDefined());
  expect(services.linkedin).toBeUndefined();
  expect(services.arxiv).toBeUndefined();
  expect(services.xVideoSummary).toBeUndefined();
  expect(await openMenu()).toBe(1);

  await services.siteLogics.cleanup();
  expect(await openMenu()).toBe(0);

  const firstLogic = services.tiktok;
  await services.siteLogics.initialize();
  expect(await openMenu()).toBe(1);
  expect(services.tiktok).toBe(firstLogic);
  await services.siteLogics.cleanup();
  expect(emitDetached).not.toHaveBeenCalled();
});

it("does not start the logic that loads after the stop", async () => {
  const { services } = setup();
  await services.siteLogics.initialize();
  await services.siteLogics.cleanup();
  await vi.waitFor(() => expect(services.tiktok).toBeDefined());
  expect(await openMenu()).toBe(0);
});
