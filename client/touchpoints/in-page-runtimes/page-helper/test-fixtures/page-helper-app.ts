import { Window as TestWindow } from "happy-dom";
import { expect, onTestFinished } from "vitest";
import { hydrateUserSettingsFromStorage } from "@app/common/features/core/utils/settings/user-settings-serialization";
import { MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT } from "@app/common/features/mobile-browser/types";
import { createGlobalUIPluginFactories } from "@/features/app-runtime/ui/create-global-ui-plugin-factories";
import { createMobileSidebarPageRuntime } from "@/features/core/live/create-mobile-sidebar-page-runtime";
import { CallbackErrorHandlingService } from "@/features/error-handling/services/callback-error-handling-service";
import { ContentScriptGlobalUILogic } from "@/features/global-ui-state/ui/content-script-global-ui-logic";
import { buildTestEntitlements } from "@/features/global-ui-state/ui/test-fixtures/content-script-harness";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { MobileNativeRpcTransport } from "@/features/mobile-browser/utils/mobile-native-rpc-transport";
import type { ResolvedMobileSidebarPageScope } from "@/features/mobile-sidebar-page/types";
import { MobileSidebarPageBridge } from "@/features/mobile-sidebar-page/utils/page-bridge/mobile-sidebar-page-bridge";
import { createPageScope } from "@/features/mobile-sidebar-page/utils/page-bridge/page-scope";
import { installMobilePageHelperHost } from "../bridge";
import { createPageHelperBackground } from "../create-page-helper-background";

export const PAGE_URL = "https://en.wikipedia.org/wiki/Memex";
const DOCUMENT_KEY = "document-1";

/** The app's relay between its sidebar view and the website view. */
function openRelay(sidebarView: Window, pageUrl: string) {
  const websiteView = new TestWindow({ url: pageUrl }) as unknown as Window;
  onTestFinished(() => (websiteView as unknown as TestWindow).happyDOM.close());
  let heldForPage: (() => void)[] | null = null;
  let observePage: (() => void) | undefined;
  const connect = (from: Window, to: Window, isToPage: boolean) => {
    const postMessage = (message: string) => {
      if (!isToPage) observePage?.();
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
    /** Reads the page as it hands the next message to the native WebView. */
    atNextMessageToApp<T>(read: () => T): Promise<T> {
      return new Promise((resolve) => {
        observePage = () => {
          observePage = undefined;
          resolve(read());
        };
      });
    },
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
export async function openPageHelper({ pageUrl = PAGE_URL } = {}) {
  const app = await setupSharedReadApp({
    entitlements: buildTestEntitlements(),
  });
  const { globalLogic, bgModules, sql, storage, holdNext } = app;
  await globalLogic.plugins.settings.loadSettings();
  const scope: ResolvedMobileSidebarPageScope = {
    ...createPageScope({
      documentKey: DOCUMENT_KEY,
      pageUrl,
      title: "Memex",
    }),
    pageId: crypto.randomUUID(),
  };
  const failures: unknown[] = [];
  let scopeReady = Promise.resolve();
  const relay = openRelay(window, pageUrl);
  const runtime = createMobileSidebarPageRuntime(window);
  runtime.startTransport(() => DOCUMENT_KEY);
  const bridge = new MobileSidebarPageBridge({
    transport: runtime.transport,
    context: { bgModules, globalLogic, events: globalLogic.events },
    scope: {
      getScope: () => scope,
      requireScope: async () => {
        await scopeReady;
        return scope;
      },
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
  const background = createPageHelperBackground({
    transport: pageTransport,
    errorHandling: new CallbackErrorHandlingService({
      report: (report) => failures.push(report.context),
    }),
    window: relay.websiteView,
  });
  const helper = new ContentScriptGlobalUILogic({
    services: app.uiServices as never,
    bgModules: background,
    rpcTransport: pageTransport,
    createPluginFactories: createGlobalUIPluginFactories,
    pageHelperMode: true,
    initialInputs: { unmountContentScript: () => {} },
  });
  await helper.initialize();
  const detachPageTools = host.attachPageTools({
    globalLogic: helper,
    pageHost: document.createElement("div"),
  });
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
    /** The background as the page has it: each call goes through the app. */
    background,
    bridge,
    helper,
    host,
    pageTransport,
    scope,
    failures,
    relay,
    /** The page stays unresolved until the returned function runs. */
    holdScope: () => {
      const ready = Promise.withResolvers<void>();
      scopeReady = ready.promise;
      onTestFinished(() => ready.resolve());
      return ready.resolve;
    },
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
