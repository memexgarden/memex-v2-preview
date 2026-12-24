import { expect, it, onTestFinished } from "vitest";
import { hydrateUserSettingsFromStorage } from "@app/common/features/core/utils/settings/user-settings-serialization";
import { createGlobalUIPluginFactories } from "@/features/app-runtime/ui/create-global-ui-plugin-factories";
import { applyViewerContentBridgeStateUpdate } from "@/features/content-viewer/utils/live-web-bridge";
import { CallbackErrorHandlingService } from "@/features/error-handling/services/callback-error-handling-service";
import { ContentScriptGlobalUILogic } from "@/features/global-ui-state/ui/content-script-global-ui-logic";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import type { ResolvedMobileSidebarPageScope } from "@/features/mobile-sidebar-page/types";
import { createPageScope } from "@/features/mobile-sidebar-page/utils/page-bridge/page-scope";
import { createPageHelperScopedModules } from "@/features/mobile-sidebar-page/utils/page-bridge/scoped-modules";
import { buildPageStateUpdate } from "@/features/mobile-sidebar-page/utils/page-bridge/state-sync";
import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
import { createPageHelperBackground } from "./create-page-helper-background";

const PAGE_URL = "https://en.wikipedia.org/wiki/Memex";

/** The page helper of a page, and the app that serves its permitted calls. */
async function openPageHelper() {
  const app = await setupSharedReadApp();
  const { globalLogic, bgModules, sql, storage, holdNext } = app;
  await globalLogic.plugins.settings.loadSettings();
  const scope: ResolvedMobileSidebarPageScope = {
    ...createPageScope({
      documentKey: "document-1",
      pageUrl: PAGE_URL,
      title: "Memex",
    }),
    pageId: crypto.randomUUID(),
  };
  const relay = new DirectRpcTransport();
  const modules = createPageHelperScopedModules({
    bgModules,
    globalLogic,
    scopeAccess: {
      requireScope: async () => scope,
      isCurrentScope: () => true,
      onPageSaveSettled: () => {},
    },
    reportError: () => {},
  });
  for (const [name, module] of Object.entries(modules)) {
    relay.register(name, module);
  }
  const failures: unknown[] = [];
  const helper = new ContentScriptGlobalUILogic({
    services: app.uiServices as never,
    bgModules: createPageHelperBackground({
      transport: relay,
      errorHandling: new CallbackErrorHandlingService({
        report: (report) => failures.push(report.context),
      }),
      window,
    }),
    rpcTransport: relay,
    createPluginFactories: createGlobalUIPluginFactories,
    pageHelperMode: true,
    initialInputs: { unmountContentScript: () => {} },
  });
  await helper.initialize();
  onTestFinished(async () => {
    await helper.cleanup();
    relay.destroy();
  });
  applyViewerContentBridgeStateUpdate({
    globalLogic: helper,
    update: buildPageStateUpdate({ globalLogic, scope }),
  });
  expect(helper.state.user?.id).toBe(app.firstUser.id);
  return {
    app,
    helper,
    failures,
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
    isTooltipStoredAsOff: async (userId: string) => {
      const { rows } = await sql.query<{ settings: Record<string, unknown> }>(
        "select settings from public.user_profiles where id=$1",
        [userId],
      );
      const { inpageUi } = hydrateUserSettingsFromStorage(rows[0].settings);
      const tooltip = inpageUi.find(({ id }) => id === "highlightTooltip");
      return tooltip?.config?.enabled === false;
    },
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

  await page.helper.cleanup();
  save.release();
  await Promise.all([first, second]);

  expect(await page.isTooltipStoredAsOff(page.app.firstUser.id)).toBe(true);
  expect(page.failures).toEqual([]);
}, 30_000);

it("does not store a change of the page helper after another account signs in", async () => {
  const page = await openPageHelper();
  await page.app.switchTo(page.app.second);

  await page.turnOffTooltip();

  expect(await page.isTooltipStoredAsOff(page.app.firstUser.id)).toBe(false);
  expect(await page.isTooltipStoredAsOff(page.app.secondUser.id)).toBe(false);
}, 30_000);
