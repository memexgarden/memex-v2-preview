import { expect, it } from "vitest";
import { setupBrowserPage } from "@/features/in-page-ui/ui/error-box/test-browser-page";

declare const showError: (message: string) => void;

const TEST_TIMEOUT_MS = 20_000;
const FAILURE =
  "Could not save content: Social-content acquisition is not configured";

// The real page tools and the real bars of the phone app over one page.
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
  createRoot(bars.container).render(
    h(FrontendAppProvider, { app }, h(SidebarRuntimeCoreShell, { sidebar })));
  let mounted;
  void mountPageHelperTools({
    transport: new DirectRpcTransport(),
    errorHandling: new CallbackErrorHandlingService({ report() {} }),
    pageHelperHost: {
      attachPageTools: () => () => {},
      firstStateApplied: Promise.resolve(),
      cleanup() {},
    },
    baseUrl: location.origin,
    tabId: 1,
    renderMode: "mobile-browser",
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
  }).then(() => {
    globalThis.showError = (message) => mounted.globalLogic.events.emitDetached({
      type: "showError", errorCategory: "red", message,
    });
  });
`;

const openPage = setupBrowserPage({
  contents: PAGE,
  resolveDir: import.meta.dirname,
});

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
])(
  "shows $name between the bars",
  async ({ message, device }) => {
    const page = await openPage(device);
    const topBar = page.getByRole("navigation", { name: "Page navigation" });
    const bottomBar = page.getByRole("navigation", { name: "Page actions" });
    await page.waitForFunction(() => typeof showError === "function");
    await page.evaluate((text) => showError(text), message);
    const error = page.getByRole("dialog", { name: FAILURE });
    await error.waitFor();
    await page.waitForTimeout(600);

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
