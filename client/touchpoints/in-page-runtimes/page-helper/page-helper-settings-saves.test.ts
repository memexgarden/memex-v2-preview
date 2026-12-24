import { Window as TestWindow } from "happy-dom";
import { expect, it, onTestFinished, vi } from "vitest";
import { hydrateUserSettingsFromStorage } from "@app/common/features/core/utils/settings/user-settings-serialization";
import { MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT } from "@app/common/features/mobile-browser/types";
import { createGlobalUIPluginFactories } from "@/features/app-runtime/ui/create-global-ui-plugin-factories";
import { createMobileSidebarPageRuntime } from "@/features/core/live/create-mobile-sidebar-page-runtime";
import { CallbackErrorHandlingService } from "@/features/error-handling/services/callback-error-handling-service";
import { ContentScriptGlobalUILogic } from "@/features/global-ui-state/ui/content-script-global-ui-logic";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { MobileNativeRpcTransport } from "@/features/mobile-browser/utils/mobile-native-rpc-transport";
import type { ResolvedMobileSidebarPageScope } from "@/features/mobile-sidebar-page/types";
import { MobileSidebarPageBridge } from "@/features/mobile-sidebar-page/utils/page-bridge/mobile-sidebar-page-bridge";
import { createPageScope } from "@/features/mobile-sidebar-page/utils/page-bridge/page-scope";
import { installMobilePageHelperHost } from "./bridge";
import { createPageHelperBackground } from "./create-page-helper-background";

const PAGE_URL = "https://en.wikipedia.org/wiki/Memex";
const DOCUMENT_KEY = "document-1";

/** The app's relay between its sidebar view and the website view. */
function openRelay(sidebarView: Window) {
  const websiteView = new TestWindow({ url: PAGE_URL }) as unknown as Window;
  onTestFinished(() => (websiteView as unknown as TestWindow).happyDOM.close());
  let heldForPage: (() => void)[] | null = null;
  const connect = (from: Window, to: Window, isToPage: boolean) => {
    const postMessage = (message: string) => {
      const deliver = () => {
        const view = to as Window & typeof globalThis;
        view.dispatchEvent(
          new view.CustomEvent(MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT, {
            detail: { ...JSON.parse(message), documentKey: DOCUMENT_KEY },
          }),
        );
      };
      if (isToPage && heldForPage) heldForPage.push(deliver);
      else queueMicrotask(deliver);
    };
    Object.assign(from, { ReactNativeWebView: { postMessage } });
  };
  connect(sidebarView, websiteView, true);
  connect(websiteView, sidebarView, false);
  return {
    websiteView,
    /** Holds the messages to the page until the returned function runs. */
    holdMessagesToPage() {
      const held: (() => void)[] = [];
      heldForPage = held;
      return () => {
        heldForPage = null;
        for (const deliver of held) deliver();
      };
    },
  };
}

/** The page helper of a page, and the app that serves its permitted calls. */
async function openPageHelper() {
  const app = await setupSharedReadApp();
  const { globalLogic, bgModules, sql, storage, holdNext } = app;
  await globalLogic.plugins.settings.loadSettings();
  const scope: ResolvedMobileSidebarPageScope = {
    ...createPageScope({
      documentKey: DOCUMENT_KEY,
      pageUrl: PAGE_URL,
      title: "Memex",
    }),
    pageId: crypto.randomUUID(),
  };
  const failures: unknown[] = [];
  const relay = openRelay(window);
  const runtime = createMobileSidebarPageRuntime(window);
  runtime.startTransport(() => DOCUMENT_KEY);
  const bridge = new MobileSidebarPageBridge({
    transport: runtime.transport,
    context: { bgModules, globalLogic, events: globalLogic.events },
    scope: {
      getScope: () => scope,
      requireScope: async () => scope,
      isCurrentScope: () => true,
      isPageHelperReady: () => true,
      onPageSaveSettled: () => {},
      onPageReportsSaved: () => {},
      onPageSidebarIntent: () => {},
    },
    reportError: (_error, context) => failures.push(context),
  });
  const pageTransport = new MobileNativeRpcTransport(relay.websiteView);
  const host = installMobilePageHelperHost({
    transport: pageTransport,
    sidebar: { openSidebar: () => {} },
    reportError: (_error, context) => failures.push(context),
  });
  const helper = new ContentScriptGlobalUILogic({
    services: app.uiServices as never,
    bgModules: createPageHelperBackground({
      transport: pageTransport,
      errorHandling: new CallbackErrorHandlingService({
        report: (report) => failures.push(report.context),
      }),
      window: relay.websiteView,
    }),
    rpcTransport: pageTransport,
    createPluginFactories: createGlobalUIPluginFactories,
    pageHelperMode: true,
    initialInputs: { unmountContentScript: () => {} },
  });
  await helper.initialize();
  const detachPageTools = host.attachPageTools({ globalLogic: helper });
  onTestFinished(async () => {
    await helper.cleanup();
    detachPageTools();
    host.cleanup();
    bridge.stop();
    pageTransport.destroy();
    runtime.stopTransport();
  });
  bridge.start();
  await bridge.pushInitialState();
  expect(helper.state.user?.id).toBe(app.firstUser.id);
  const readSettings = async (userId: string) => {
    const { rows } = await sql.query<{ settings: Record<string, unknown> }>(
      "select settings from public.user_profiles where id=$1",
      [userId],
    );
    return hydrateUserSettingsFromStorage(rows[0].settings);
  };
  return {
    app,
    helper,
    failures,
    relay,
    /** The page tools close and their host stays, as at the end of a page. */
    closePageTools: async () => {
      detachPageTools();
      await helper.cleanup();
    },
    turnOffTooltip: () =>
      helper.plugins.settings.updateSettingConfig("highlightTooltip", {
        enabled: false,
      }),
    chooseColor: (color: number) =>
      helper.plugins.settings.updateHighlightDefaultColorLocal(color),
    /** Holds the next save of the app before it writes. */
    holdNextSave: () => {
      storage.user.clearUserCache();
      return holdNext("user_profiles");
    },
    signInSecondAccount: async () => {
      await app.switchTo(app.second);
      globalLogic.acceptAuthenticatedUser(app.secondUser);
    },
    loadSettings: () => globalLogic.plugins.settings.loadSettings(),
    isTooltipStoredAsOff: async (userId: string) => {
      const { inpageUi } = await readSettings(userId);
      const tooltip = inpageUi.find(({ id }) => id === "highlightTooltip");
      return tooltip?.config?.enabled === false;
    },
    getStoredColor: async (userId: string) =>
      (await readSettings(userId)).highlightColors.localConfig?.defaultColor,
  };
}

it("stores a setting that the page helper changes", async () => {
  const page = await openPageHelper();

  await page.turnOffTooltip();

  expect(await page.isTooltipStoredAsOff(page.app.firstUser.id)).toBe(true);
  expect(page.failures).toEqual([]);
}, 30_000);

it("sends a queued change when the page helper closes during a save", async () => {
  const page = await openPageHelper();
  const save = page.holdNextSave();
  const first = page.chooseColor(2);
  const second = page.turnOffTooltip();
  await save.reached;

  await page.closePageTools();
  save.release();
  await Promise.all([first, second]);

  expect(await page.isTooltipStoredAsOff(page.app.firstUser.id)).toBe(true);
  expect(await page.getStoredColor(page.app.firstUser.id)).toBe(2);
  expect(page.failures).toEqual([]);
}, 30_000);

it("stores no change of the page helper for an account that it does not have yet", async () => {
  const page = await openPageHelper();
  const { firstUser, secondUser } = page.app;
  const deliverToPage = page.relay.holdMessagesToPage();
  await page.signInSecondAccount();
  await page.loadSettings();

  const save = page.turnOffTooltip();
  await new Promise((resolve) => setTimeout(resolve, 0));
  deliverToPage();
  await save;

  expect(await page.isTooltipStoredAsOff(firstUser.id)).toBe(false);
  expect(await page.isTooltipStoredAsOff(secondUser.id)).toBe(false);
  expect(page.failures).toEqual(["settings-earlier-account-failed"]);
  expect(page.helper.state.user?.id).toBe(secondUser.id);

  await vi.waitFor(async () => {
    await page.turnOffTooltip();
    expect(await page.isTooltipStoredAsOff(secondUser.id)).toBe(true);
  });
  expect(await page.isTooltipStoredAsOff(firstUser.id)).toBe(false);
}, 30_000);

it("does not store a queued change of a closed page helper for the next account", async () => {
  const page = await openPageHelper();
  const { secondUser } = page.app;
  const save = page.holdNextSave();
  const first = page.chooseColor(2);
  const second = page.turnOffTooltip();
  await save.reached;

  await page.closePageTools();
  await page.signInSecondAccount();
  await page.loadSettings();
  save.release();
  await Promise.allSettled([first, second]);

  expect(await page.isTooltipStoredAsOff(secondUser.id)).toBe(false);
  expect(await page.getStoredColor(secondUser.id)).not.toBe(2);
  expect(page.failures).toContain("mobile-sidebar:push-account");
}, 30_000);

it("does not store the settings of the earlier account with a change of the next one", async () => {
  const page = await openPageHelper();
  const { secondUser } = page.app;
  await page.turnOffTooltip();
  await page.signInSecondAccount();
  await vi.waitFor(() =>
    expect(page.helper.state.user?.id).toBe(secondUser.id),
  );
  const deliverToPage = page.relay.holdMessagesToPage();
  await page.loadSettings();

  const save = page.chooseColor(2).catch(() => {});
  await new Promise((resolve) => setTimeout(resolve, 0));
  deliverToPage();
  await save;

  expect(await page.isTooltipStoredAsOff(secondUser.id)).toBe(false);
  await page.chooseColor(2);
  expect(await page.getStoredColor(secondUser.id)).toBe(2);
  expect(await page.isTooltipStoredAsOff(secondUser.id)).toBe(false);
}, 30_000);
