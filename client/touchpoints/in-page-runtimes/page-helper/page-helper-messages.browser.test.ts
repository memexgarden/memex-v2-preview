import type { Page } from "playwright";
import { expect, it } from "vitest";
import { setupBrowserPage } from "@/features/in-page-ui/ui/error-box/test-browser-page";

type RenderMode = "mobile-browser" | "viewer-frame";
declare const showError: (message: string) => void;
declare const startPage: (options: {
  renderMode: RenderMode;
  hasBars: boolean;
}) => Promise<void>;

const TEST_TIMEOUT_MS = 20_000;
const FAILURE =
  "Could not save content: Social-content acquisition is not configured";

// The real page tools and the real phone bars over one page.
const PAGE = `
  import { createElement as h } from "react";
  import { createRoot } from "react-dom/client";
  import { ConsoleLoggerService } from "@app/common/features/core/services/console-logger-service";
  import { createAppRuntimeConfig } from "@/features/core/live/create-app-runtime-config";
  import { createPublicFrontendApp } from "@/features/core/live/create-public-frontend-app";
  import { FrontendAppProvider } from "@/features/core/ui/frontend-app-context";
  import { CallbackErrorHandlingService } from "@/features/error-handling/services/callback-error-handling-service";
  import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
  import { createContainerInShadowRoot } from "@/features/in-page-ui/ui/shadow-dom-container";
  import { createMount } from "@/features/in-page-ui/ui/shadow-dom-mount";
  import { SidebarRuntimeCoreShell } from "../sidebar-runtime/core-shell";
  import { mobileMountCss } from "../sidebar-runtime/runtime-globals";
  import { mountPageHelperTools } from "./mount-page-tools";

  const bars = createMount({
    hostElementId: "bars-host",
    containerElementId: "bars",
    hostElementCss: mobileMountCss,
    containerElementCss: mobileMountCss,
  });
  const sidebar = { openSidebar() {} };
  const { app } = createPublicFrontendApp({
    runtimeConfig: createAppRuntimeConfig(),
    logger: new ConsoleLoggerService({ minLevel: "error" }),
  });
  globalThis.startPage = async ({ renderMode, hasBars }) => {
    if (hasBars) createRoot(bars.container).render(
      h(FrontendAppProvider, { app }, h(SidebarRuntimeCoreShell, { sidebar })));
    let mounted;
    await mountPageHelperTools({
      transport: new DirectRpcTransport(),
      errorHandling: new CallbackErrorHandlingService({ report() {} }),
      pageHelperHost: {
        attachPageTools: () => () => {},
        firstStateApplied: Promise.resolve(),
        cleanup() {},
      },
      baseUrl: location.origin,
      tabId: 1,
      renderMode,
      sidebar,
      createMount: () => createContainerInShadowRoot({
        mount: bars,
        containerElementId: "page-tools",
        containerElementCss: mobileMountCss,
      }),
      removeMount: ({ container }) => container.remove(),
      isCurrent: () => true,
      unmountContentScript() {},
      onMount: (tools) => { mounted = tools; },
    });
    globalThis.showError = (message) => mounted.globalLogic.events.emitDetached({
      type: "showError", errorCategory: "red", message,
    });
  };
`;

const openPage = setupBrowserPage({
  contents: PAGE,
  resolveDir: import.meta.dirname,
});

async function showErrorOn(page: Page, message: string) {
  // The page tools listen for errors once their message area is on the page.
  await page
    .getByRole("region", { name: "Notifications" })
    .waitFor({ state: "attached" });
  await page.evaluate((text) => showError(text), message);
  const error = page.getByRole("dialog", { name: FAILURE });
  await error.waitFor();
  await page.waitForTimeout(600);
  return error;
}

const PHONE = { width: 390, height: 844, isPhone: true };
const LONG_FAILURE = `${FAILURE}. `.repeat(6).trim();
it.each([
  { name: "a short error on a phone", message: FAILURE, device: PHONE },
  { name: "a long error on a phone", message: LONG_FAILURE, device: PHONE },
  {
    name: "an error on a website with small text",
    message: FAILURE,
    device: { ...PHONE, rootFontSize: "62.5%" },
  },
  {
    name: "an error on a website with large text",
    message: FAILURE,
    device: { ...PHONE, rootFontSize: "125%" },
  },
  {
    name: "an error on a tablet",
    message: FAILURE,
    device: { ...PHONE, width: 820, height: 1180 },
  },
  {
    name: "an error in the reader on a phone",
    message: FAILURE,
    device: PHONE,
    renderMode: "viewer-frame" as const,
  },
  {
    name: "an error in the reader on a phone in landscape",
    message: FAILURE,
    device: { ...PHONE, width: 740, height: 360 },
    renderMode: "viewer-frame" as const,
  },
])(
  "shows $name between the bars",
  async ({ message, device, renderMode = "mobile-browser" as const }) => {
    const page = await openPage(device);
    await page.evaluate((options) => startPage(options), {
      renderMode,
      hasBars: true,
    });
    const topBar = page.getByRole("navigation", { name: "Page navigation" });
    const bottomBar = page.getByRole("navigation", { name: "Page actions" });
    const error = await showErrorOn(page, message);

    const top = (await topBar.boundingBox())!;
    const box = (await error.boundingBox())!;
    const bottom = (await bottomBar.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(top.y + top.height);
    expect(box.y + box.height).toBeLessThanOrEqual(bottom.y);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(device.width);
    // Playwright clicks only when nothing else is on top of the button.
    for (const button of [
      topBar.getByRole("button", { name: "Back" }),
      bottomBar.getByRole("button", { name: "Notes" }),
      error.getByRole("button", { name: "Chat with Support" }),
    ])
      await button.click({ trial: true });
  },
  TEST_TIMEOUT_MS,
);

it(
  "keeps an error in a wide reader at the bottom edge, where no bar is",
  async () => {
    const device = { width: 1280, height: 720, isPhone: false };
    const page = await openPage(device);
    await page.evaluate((options) => startPage(options), {
      renderMode: "viewer-frame" as const,
      hasBars: false,
    });
    const error = await showErrorOn(page, FAILURE);

    const box = (await error.boundingBox())!;
    expect(device.height - box.y - box.height).toBe(32);
  },
  TEST_TIMEOUT_MS,
);
