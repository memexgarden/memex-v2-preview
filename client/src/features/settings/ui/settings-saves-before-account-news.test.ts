import { expect, it, onTestFinished, vi } from "vitest";
import { hydrateUserSettingsFromStorage } from "@app/common/features/core/utils/settings/user-settings-serialization";
import { DEFAULT_ACTION_RIBBON_ORDER } from "@app/common/features/users/types";
import { AiRuntimeClientService } from "@/features/ai-runtime/services/ai-runtime-client-service";
import { ProviderConnectionGateLogic } from "@/features/ai-chat/ui/provider-connection-gate/provider-connection-gate-logic";
import { SaveAnywherePromptLogic } from "@/features/dashboard/ui/save-anywhere-prompt-logic";
import {
  accountOf,
  watchCloudCalls,
} from "@/features/global-ui-state/ui/test-fixtures/cloud-call-watch";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import {
  createActionRibbonReorder,
  finishActionRibbonReorder,
} from "@/features/in-page-ui/ui/sidebar/action-ribbon-reorder";

/**
 * The page shows the first account. `signInSecond` changes the session, and
 * the page has no news of it yet.
 */
async function openPage() {
  const app = await setupSharedReadApp();
  const { bgModules, globalLogic, services, sql, uiServices } = app;
  const { calls } = watchCloudCalls(app);
  const keyOwners: string[] = [];
  const token = Promise.withResolvers<void>();
  token.resolve();
  let tokenGate = token.promise;
  services.aiRuntime = new AiRuntimeClientService({
    baseUrl: "http://127.0.0.1:18084",
    getAccessToken: async () => {
      await tokenGate;
      return (await services.auth.getCurrentSession())?.accessToken;
    },
    fetch: async (_, init) => {
      const { Authorization } = init!.headers as Record<string, string>;
      keyOwners.push(accountOf(Authorization));
      return Response.json({ connection: { id: "connection-1" } });
    },
  });
  return {
    ...app,
    calls,
    keyOwners,
    holdToken: () => {
      const gate = Promise.withResolvers<void>();
      onTestFinished(() => gate.resolve());
      tokenGate = gate.promise;
      return gate.resolve;
    },
    signInSecond: () => app.switchTo(app.second),
    storedSettings: async (userId: string) => {
      const { rows } = await sql.query<{ settings: Record<string, unknown> }>(
        "select settings from public.user_profiles where id=$1",
        [userId],
      );
      return hydrateUserSettingsFromStorage(rows[0].settings);
    },
    openGate: async () => {
      const gate = new ProviderConnectionGateLogic({
        bgModules,
        globalLogic,
        services: uiServices,
        initialInputs: { onConnected: async () => undefined },
      });
      await gate.initialize();
      onTestFinished(() => gate.cleanup());
      return gate;
    },
  };
}

it("does not store the button order of the shown account for the next one", async () => {
  const page = await openPage();
  const { bgModules, globalLogic, secondUser } = page;
  const before = await page.storedSettings(secondUser.id);
  await page.signInSecond();

  await finishActionRibbonReorder({
    bgModules,
    globalLogic,
    logger: page.logger,
    signal: new AbortController().signal,
    reorder: {
      ...createActionRibbonReorder(),
      pendingOrder: DEFAULT_ACTION_RIBBON_ORDER.toReversed(),
    },
    setState: () => undefined,
    cancelRibbonClose: () => undefined,
  });

  expect(await page.storedSettings(secondUser.id)).toEqual(before);
}, 30_000);

it("does not mark the phone app of the shown account for the next one", async () => {
  const page = await openPage();
  await page.signInSecond();
  const logic = new SaveAnywherePromptLogic({
    services: { logger: page.logger },
    bgModules: page.bgModules,
    browserWindow: {
      __memexHostEnvironment: {
        presentation: "touch",
        deviceType: "phone",
        capabilities: {
          nativeShell: true,
          nativeOAuth: true,
          nativePurchases: true,
          nativeRestorePurchases: true,
          nativeShare: true,
          nativeBrowser: true,
        },
      },
    } as never,
    initialInputs: {
      hasUser: true,
      userId: page.firstUser.id,
      hasUsedMobileApp: false,
      hasInstalledExtension: false,
      isMobileLayout: false,
    },
  });
  onTestFinished(() => logic.cleanup());
  await logic.initialize();
  await vi.waitFor(() =>
    expect(logic.state.mobileUsageState).toMatch(/success|error/),
  );

  const { mobileApp } = await page.storedSettings(page.secondUser.id);
  expect(mobileApp.config.lastSeenAt).toBeFalsy();
}, 30_000);

it.each(["openrouter", "claude"] as const)(
  "does not store the %s key of the shown account for the next one",
  async (provider) => {
    const page = await openPage();
    const gate = await page.openGate();
    gate.setApiKeyDraft(provider, "key-of-the-first");
    await page.signInSecond();

    await gate.connectApiKey(provider);

    expect(page.calls).not.toContain("manage-openrouter-key");
    expect(page.keyOwners).toEqual([]);
    expect(gate.state.connectionState).toBe("error");
  },
  30_000,
);

it("sends a key with the account that saved it when another one signs in on the way", async () => {
  const page = await openPage();
  const gate = await page.openGate();
  const release = page.holdToken();
  gate.setApiKeyDraft("claude", "key-of-the-first");
  const connecting = gate.connectApiKey("claude");
  await new Promise((resolve) => setTimeout(resolve, 50));
  await page.signInSecond();
  release();
  await connecting;

  expect(page.keyOwners).toEqual([page.firstUser.id]);
}, 30_000);
