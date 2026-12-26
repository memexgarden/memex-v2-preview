import { expect, it } from "vitest";
import { setupBrowserPage } from "@/features/in-page-ui/ui/error-box/test-browser-page";
import { createMobileSidebarInlineIconsPlugin } from "../../../build-config/in-page-runtimes/inline-icons-plugin";
import { getSharedPublicFilesSourceDirs } from "../../extension/scripts/extension-static.mjs";
import { ICON_EXT_PATH_REGISTRY } from "@/features/icons/utils/constants";

declare const startPage: (hasIcons: boolean) => Promise<void>;
declare const sidebarActions: string[];

const TEST_TIMEOUT_MS = 20_000;
const LOGO_FAILURE = "Could not load the Memex video button logo.";

const icons = createMobileSidebarInlineIconsPlugin({
  isSidebarRuntime: true,
  sharedPublicFilesSourceDirs: getSharedPublicFilesSourceDirs(
    new URL("../../..", import.meta.url).pathname,
  ),
  sharedIconRegistryAssetPaths: Object.values(ICON_EXT_PATH_REGISTRY).filter(
    (path) => path !== null,
  ),
});
const loadIcons = icons.load as unknown as (id: string) => Promise<string>;
const iconModule = await loadIcons(
  "\0virtual:memex-mobile-sidebar-inline-icons",
);

const PAGE = `
  import { CallbackErrorHandlingService } from "@/features/error-handling/services/callback-error-handling-service";
  import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
  import { createMount } from "@/features/in-page-ui/ui/shadow-dom-mount";
  import { mobileMountCss } from "../sidebar-runtime/runtime-globals";
  import { installMobilePageHelperHost } from "./bridge";
  import { mountPageHelperTools } from "./mount-page-tools";
  ${iconModule}
  globalThis.sidebarActions = [];
  const sidebar = { openSidebar: (action) => sidebarActions.push(action) };
  globalThis.startPage = async (hasIcons) => {
    const transport = new DirectRpcTransport();
    await mountPageHelperTools({
      transport,
      errorHandling: new CallbackErrorHandlingService({ report() {} }),
      pageHelperHost: installMobilePageHelperHost({ transport, sidebar, reportError() {} }),
      baseUrl: "https://memex.garden",
      tabId: 1,
      renderMode: "mobile-browser",
      sidebar,
      inlineIcons: hasIcons ? MOBILE_SIDEBAR_INLINE_ICONS : {},
      createMount: () => createMount({
        hostElementId: "page-tools-host",
        containerElementId: "page-tools",
        hostElementCss: mobileMountCss,
        containerElementCss: mobileMountCss,
      }),
      removeMount: (mount) => mount.remove(),
      isCurrent: () => true,
      unmountContentScript() {},
      onMount() {},
    });
  };
`;
const openPage = setupBrowserPage({
  contents: PAGE,
  resolveDir: import.meta.dirname,
});

async function openXPost({ hasIcons }: { hasIcons: boolean }) {
  const page = await openPage({
    width: 390,
    height: 844,
    isPhone: true,
    url: "https://x.com/home",
    // The part of the policy of x.com that a file of Memex meets.
    contentSecurityPolicy:
      "connect-src 'self' data: blob:; img-src 'self' data: blob:",
  });
  await page.evaluate(() => {
    const article = document.createElement("article");
    article.style.cssText = "margin: 420px 16px 0; font: 15px sans-serif";
    article.innerHTML = `
      <a href="/writer/status/11"><time>1h</time></a>
      <p>A video post</p>
      <div style="display: flex; gap: 8px; padding: 12px; background: #000; border-radius: 12px">
        <video style="width: 200px; height: 120px"></video>
        <div><button aria-label="Play" style="color: #fff; width: 36px; height: 36px; border: 0; background: none">
          <svg viewBox="0 0 9 9" width="18" height="18" fill="currentColor"><path d="M1 0l8 4.5L1 9z"/></svg>
        </button></div>
      </div>`;
    document.body.append(article);
  });
  await page.evaluate((withIcons) => startPage(withIcons), hasIcons);
  await page
    .getByRole("region", { name: "Notifications" })
    .waitFor({ state: "attached" });
  const button = page.getByRole("button", { name: "Memex video actions" });
  await button.waitFor();
  return { page, button };
}

it(
  "opens the video actions from the Memex button on a phone",
  async () => {
    const { page, button } = await openXPost({ hasIcons: true });
    await button.locator("svg path").first().waitFor({ state: "attached" });

    await button.tap();
    const summarize = page.getByRole("menuitem", { name: "Summarize" });
    await summarize.waitFor();
    expect(await page.getByText(LOGO_FAILURE).count()).toBe(0);

    await page.getByRole("menuitem", { name: "Transcript" }).tap();
    await expect
      .poll(() => page.evaluate(() => sidebarActions))
      .toEqual(["open"]);
  },
  TEST_TIMEOUT_MS,
);

it(
  "shows one message on a phone when the logo of the button cannot load",
  async () => {
    const { page } = await openXPost({ hasIcons: false });

    await page.getByText(LOGO_FAILURE).waitFor();
    await page.waitForTimeout(600);
    expect(await page.getByText(LOGO_FAILURE).count()).toBe(1);
  },
  TEST_TIMEOUT_MS,
);
