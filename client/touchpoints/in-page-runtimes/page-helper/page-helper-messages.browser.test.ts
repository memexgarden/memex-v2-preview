import type { Frame, Page } from "playwright";
import { expect, it } from "vitest";
import { setupBrowserPage } from "@/features/in-page-ui/ui/error-box/test-browser-page";

type RenderMode = "mobile-browser" | "viewer-frame";
declare const showError: (message: string) => void;
declare const startPage: (options: {
  renderMode: RenderMode;
  hasBars: boolean;
}) => Promise<void>;
declare const startReader: () => Promise<void>;

const TEST_TIMEOUT_MS = 20_000;
const FAILURE =
  "Could not save content: Social-content acquisition is not configured";

// The real page tools and the real phone bars. A website has both in one
// document. In the reader the page tools run in a sandboxed frame. The frame
// transport and the safe area message are real, and the page state is not.
const PAGE = `
  import { createElement as h } from "react";
  import { createRoot } from "react-dom/client";
  import { ConsoleLoggerService } from "@app/common/features/core/services/console-logger-service";
  import { createAppRuntimeConfig } from "@/features/core/live/create-app-runtime-config";
  import { createPublicFrontendApp } from "@/features/core/live/create-public-frontend-app";
  import { FrontendAppProvider } from "@/features/core/ui/frontend-app-context";
  import { CallbackErrorHandlingService } from "@/features/error-handling/services/callback-error-handling-service";
  import { ViewerLivePageBridge } from "@/features/content-viewer/utils/live-page-bridge";
  import { createViewerContentFrameBridgeTransport } from "@/features/content-viewer/utils/live-web-bridge";
  import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
  import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
  import { createContainerInShadowRoot } from "@/features/in-page-ui/ui/shadow-dom-container";
  import { createMount } from "@/features/in-page-ui/ui/shadow-dom-mount";
  import { SidebarRuntimeCoreShell } from "../sidebar-runtime/core-shell";
  import { mobileMountCss } from "../sidebar-runtime/runtime-globals";
  import { installMobilePageHelperHost } from "./bridge";
  import { mountPageHelperTools } from "./mount-page-tools";

  const bars = createMount({
    hostElementId: "bars-host",
    containerElementId: "bars",
    hostElementCss: mobileMountCss,
    containerElementCss: mobileMountCss,
  });
  const sidebar = { openSidebar() {} };
  const showBars = () => {
    const { app } = createPublicFrontendApp({
      runtimeConfig: createAppRuntimeConfig(),
      logger: new ConsoleLoggerService({ minLevel: "error" }),
    });
    createRoot(bars.container).render(
      h(FrontendAppProvider, { app }, h(SidebarRuntimeCoreShell, { sidebar })));
  };
  globalThis.startReader = async () => {
    const iframe = document.createElement("iframe");
    iframe.sandbox = "allow-scripts";
    iframe.style.cssText = "position: fixed; inset: 0; width: 100%; height: 100%; border: 0";
    iframe.src = "/?frame";
    document.body.append(iframe);
    showBars();
    const bridge = new ViewerLivePageBridge({
      iframe,
      frameId: FRAME_ID,
      context: { globalLogic: { state: {} } },
      pageBridgeRuntime: {
        createPageScope: () => ({}),
        createBridge: () => ({ start() {}, async pushInitialState() {} }),
      },
      page: { entity: { id: "page" }, sourceUrl: location.href, title: "" },
    });
    await runBoundaryEffect(bridge.start());
  };
  const FRAME_ID = "reader-frame";
  if (location.search === "?frame") {
    for (const name of ["localStorage", "sessionStorage"])
      Object.defineProperty(window, name, { value: { getItem: () => null, setItem() {}, removeItem() {} } });
    const frame = createViewerContentFrameBridgeTransport({
      config: {
        frameId: FRAME_ID,
        sourceUrl: location.href,
        parentOrigin: new URL(location.href).origin,
      },
    });
    startTools({
      renderMode: "viewer-frame",
      transport: frame.transport,
      pageHelperHost: installMobilePageHelperHost({
        transport: frame.transport,
        sidebar,
        reportError() {},
      }),
    }).then(frame.postReady);
  }
  globalThis.startPage = async ({ renderMode, hasBars }) => {
    if (hasBars) showBars();
    await startTools({
      renderMode,
      transport: new DirectRpcTransport(),
      pageHelperHost: {
        attachPageTools: () => () => {},
        firstStateApplied: Promise.resolve(),
        cleanup() {},
      },
    });
  };
  async function startTools({ renderMode, transport, pageHelperHost }) {
    let mounted;
    await mountPageHelperTools({
      transport,
      errorHandling: new CallbackErrorHandlingService({ report() {} }),
      pageHelperHost,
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
  }
`;

const openPage = setupBrowserPage({
  contents: PAGE,
  resolveDir: import.meta.dirname,
});

async function showErrorOn(page: Page | Frame, message: string) {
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

/** The space for the home indicator of a phone. */
async function setBottomSafeArea(page: Page, bottom: number) {
  const devTools = await page.context().newCDPSession(page);
  await devTools.send("Emulation.setSafeAreaInsetsOverride", {
    insets: { bottom, bottomMax: bottom },
  });
}

/** Android's web view gets the space from the app, on the reader page only. */
const setBottomSafeAreaFromApp = (page: Page, bottom: number) =>
  page.evaluate(
    (height) =>
      document.documentElement.style.setProperty(
        "--memex-native-safe-area-inset-bottom",
        `${height}px`,
      ),
    bottom,
  );

const PHONE = { width: 390, height: 844, isPhone: true };
const LANDSCAPE_PHONE = { ...PHONE, width: 740, height: 360 };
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
    isReader: true,
  },
  {
    name: "an error in the reader on a phone in landscape",
    message: FAILURE,
    device: LANDSCAPE_PHONE,
    isReader: true,
  },
  {
    name: "an error on a website over the home indicator",
    message: FAILURE,
    device: PHONE,
    safeArea: 34,
  },
  {
    name: "an error on a website over the home indicator in landscape",
    message: FAILURE,
    device: LANDSCAPE_PHONE,
    safeArea: 21,
  },
  {
    name: "an error in the reader over the home indicator",
    message: FAILURE,
    device: PHONE,
    isReader: true,
    safeArea: 34,
  },
  {
    name: "an error in the reader over the home indicator in landscape",
    message: FAILURE,
    device: LANDSCAPE_PHONE,
    isReader: true,
    safeArea: 21,
  },
])(
  "shows $name between the bars",
  async ({ message, device, isReader = false, safeArea = 0 }) => {
    const page = await openPage(device);
    if (isReader) await page.evaluate(() => startReader());
    else {
      await page.evaluate((options) => startPage(options), {
        renderMode: "mobile-browser" as const,
        hasBars: true,
      });
    }
    if (safeArea)
      await (isReader ? setBottomSafeAreaFromApp : setBottomSafeArea)(
        page,
        safeArea,
      );
    const topBar = page.getByRole("navigation", { name: "Page navigation" });
    const bottomBar = page.getByRole("navigation", { name: "Page actions" });
    const error = await showErrorOn(
      isReader ? page.frames()[1] : page,
      message,
    );

    const top = (await topBar.boundingBox())!;
    const box = (await error.boundingBox())!;
    const bottom = (await bottomBar.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(top.y + top.height);
    expect(box.y + box.height).toBeLessThanOrEqual(bottom.y);
    // The bar's button is above the safe area.
    const notes = bottomBar.getByRole("button", { name: "Notes" });
    const button = (await notes.boundingBox())!;
    expect(device.height - button.y - button.height).toBeGreaterThanOrEqual(
      safeArea,
    );
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(device.width);
    // Playwright clicks only when nothing else is on top of the button.
    for (const target of [
      topBar.getByRole("button", { name: "Back" }),
      notes,
      error.getByRole("button", { name: "Chat with Support" }),
    ])
      await target.click({ trial: true });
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
