import { expect, it, vi } from "vitest";
import { hydrateUserSettingsFromStorage } from "@app/common/features/core/utils/settings/user-settings-serialization";
import {
  DEFAULT_ACTION_RIBBON_ORDER,
  SETTINGS_CONFIG,
} from "@app/common/features/users/types";
import {
  holdCloudCalls,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { connectionSummary } from "../ui/test-settings-global-plugin";

type Account = "firstUser" | "secondUser";
const ACCOUNT_CHANGED = { errorCode: "ACCOUNT_CHANGED" };

/** The real background of two accounts. The first one is signed in. */
async function openBackground() {
  const app = await setupSharedReadApp();
  const { bgModules, modules, services, sql, storage, cloud, holdNext } = app;
  const { settings } = bgModules;
  const tokens: (string | undefined)[] = [];
  const { callFunction } = cloud;
  cloud.callFunction = ((name: never, input: never, options?: never) => {
    if (String(name).startsWith("manage-")) {
      tokens.push(
        (options as { accessToken?: string } | undefined)?.accessToken,
      );
    }
    return callFunction.call(cloud, name, input, options);
  }) as typeof callFunction;
  const storedSettings = async (account: Account) => {
    const { rows } = await sql.query<{ settings: Record<string, unknown> }>(
      "select settings from public.user_profiles where id=$1",
      [app[account].id],
    );
    return rows[0].settings;
  };
  return {
    settings,
    tokens,
    storedSettings,
    services,
    firstToken: app.first.access_token,
    first: { expectedUserId: app.firstUser.id },
    loadProfile: async () => {
      await modules.auth.initialize();
      await bgModules.auth.getCurrentUser();
    },
    signInSecond: () => app.switchTo(app.second),
    holdCalls: (name: string) =>
      holdCloudCalls<{ action: string }>(cloud, name),
    /** Holds the next read or write of a profile. */
    holdNextProfile: () => {
      storage.user.clearUserCache();
      return holdNext("user_profiles");
    },
    firstSettings: () => storage.user.getCurrentUserSettings(app.firstUser.id),
  };
}

it("does not store a waiting OpenRouter key for the next account", async () => {
  const app = await openBackground();
  const calls = app.holdCalls("manage-openrouter-key");
  const first = app.settings.saveOpenRouterApiKey("sk-or-first");
  const { reply } = await calls.next();
  const waiting = app.settings.saveOpenRouterApiKey("sk-or-second");
  const rejected = expect(waiting).rejects.toMatchObject(ACCOUNT_CHANGED);
  await new Promise((resolve) => setTimeout(resolve, 50));

  await app.signInSecond();
  reply.resolve({ settings: await app.firstSettings() });
  await Promise.all([first, rejected]);

  expect(calls.calls.map(({ input }) => input)).toEqual([
    { action: "save", openRouterApiKey: "sk-or-first" },
  ]);
  expect(app.tokens).toEqual([app.firstToken]);
}, 30000);

it("keeps the order of the writes when one between them is refused", async () => {
  const app = await openBackground();
  const calls = app.holdCalls("manage-openrouter-key");
  const save = app.settings.saveOpenRouterApiKey("sk-or-first");
  const { reply } = await calls.next();
  await expect(
    app.settings.saveOpenRouterApiKey("sk-or-other", {
      expectedUserId: "another-account",
    }),
  ).rejects.toMatchObject(ACCOUNT_CHANGED);
  const remove = app.settings.removeOpenRouterApiKey();
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(calls.calls).toHaveLength(1);

  const settings = await app.firstSettings();
  reply.resolve({ settings });
  (await calls.next(1)).reply.resolve({ settings });
  await Promise.all([save, remove]);

  expect(calls.calls.map(({ input }) => input.action)).toEqual([
    "save",
    "remove",
  ]);
}, 30000);

it("does not store waiting X credentials for the next account", async () => {
  const app = await openBackground();
  const calls = app.holdCalls("manage-x-developer-credentials");
  const first = app.settings.saveXDeveloperCredentials({} as never);
  const { reply } = await calls.next();
  const waiting = app.settings.removeXDeveloperCredentials();
  const rejected = expect(waiting).rejects.toMatchObject(ACCOUNT_CHANGED);
  await new Promise((resolve) => setTimeout(resolve, 50));

  await app.signInSecond();
  reply.resolve({ credential: { configured: true } });
  await Promise.all([first, rejected]);

  expect(calls.calls.map(({ input }) => input.action)).toEqual(["save"]);
  expect(app.tokens).toEqual([app.firstToken]);
}, 30000);

it("keeps a key change when only the connections cannot be read", async () => {
  const app = await openBackground();
  await app.loadProfile();
  const calls = app.holdCalls("manage-openrouter-key");
  const aiRuntime = app.services.aiRuntime!;
  const openRouter = {
    ...connectionSummary("openrouter-connection"),
    provider: "openrouter",
  };
  const claude = {
    ...connectionSummary("claude-connection"),
    provider: "claude",
  };
  const reports = vi.spyOn(app.services.errorHandling, "captureError");
  const listChanges: unknown[] = [];
  app.settings.events.listen((event) => {
    if (event.type === "settingsChanged")
      listChanges.push(event.hasOldConnections);
  });
  const settings = await app.firstSettings();
  aiRuntime.listConnections = async () => [openRouter, claude] as never;
  const first = app.settings.saveOpenRouterApiKey("sk-or-first");
  (await calls.next()).reply.resolve({ settings });
  await first;
  aiRuntime.listConnections = async () => {
    throw new Error("offline");
  };

  const save = app.settings.saveOpenRouterApiKey("sk-or-second");
  (await calls.next(1)).reply.resolve({ settings });
  const saved = await save;
  const remove = app.settings.removeOpenRouterApiKey();
  (await calls.next(2)).reply.resolve({ settings });
  const removed = await remove;

  expect(saved.aiChat.config.aiProviderConnections).toMatchObject([
    { id: "openrouter-connection" },
    { id: "claude-connection" },
  ]);
  expect(removed.aiChat.config.aiProviderConnections).toMatchObject([
    { id: "claude-connection" },
  ]);
  await expect.poll(() => listChanges).toEqual([undefined, true, true]);
  const context = "refresh-connections-after-openrouter-key-change";
  expect(reports.mock.calls.map(([, options]) => options?.context)).toEqual([
    context,
    context,
  ]);
}, 30000);

it("does not give the connections of the next account to the one that saved a key", async () => {
  const app = await openBackground();
  const calls = app.holdCalls("manage-openrouter-key");
  app.services.aiRuntime!.listConnections = async () => {
    await app.signInSecond();
    return [connectionSummary("second-connection")] as never;
  };
  const save = app.settings.saveOpenRouterApiKey("sk-or-first");
  (await calls.next()).reply.resolve({ settings: await app.firstSettings() });

  const { aiChat } = await save;
  expect(aiChat.config.aiProviderConnections).toEqual([]);
}, 30000);

it.each<[string, (app: OpenBackground) => Promise<unknown>]>([
  [
    "button order",
    ({ settings }) =>
      settings.updateActionRibbonOrder(
        DEFAULT_ACTION_RIBBON_ORDER.toReversed(),
      ),
  ],
  [
    "first use of the phone app",
    ({ settings }) => settings.markMobileAppSeen(),
  ],
  ["MCP key", ({ settings }) => settings.generateMcpApiKey()],
])(
  "does not store the %s of one account for the next account",
  async (_, change) => {
    const app = await openBackground();
    const before = await app.storedSettings("secondUser");
    const read = app.holdNextProfile();
    const outcome = change(app).then(
      () => "stored",
      (error: unknown) => error,
    );
    await read.reached;

    await app.signInSecond();
    read.release();

    expect(await outcome).not.toBe("stored");
    expect(await app.storedSettings("secondUser")).toEqual(before);
  },
  30000,
);

it("refuses each write of a page that shows the previous account", async () => {
  const app = await openBackground();
  const { settings, first } = app;
  const before = await app.storedSettings("secondUser");
  const changed = hydrateUserSettingsFromStorage({
    [SETTINGS_CONFIG.hideScrollbars.id]: { enabled: true },
  });
  await app.signInSecond();

  const writes = [
    settings.updateSettings(changed, first),
    settings.updateSettingsForSettingsRoute(changed, first),
    settings.generateMcpApiKey(first),
    settings.saveOpenRouterApiKey("sk-or-first", first),
    settings.removeOpenRouterApiKey(first),
    settings.saveXDeveloperCredentials({} as never, first),
    settings.removeXDeveloperCredentials(first),
    settings.manageXSync({ action: "disconnect" }, first),
  ];
  for (const write of writes) {
    await expect(write).rejects.toMatchObject(ACCOUNT_CHANGED);
  }

  expect(app.tokens).toEqual([]);
  expect(await app.storedSettings("secondUser")).toEqual(before);
}, 30000);

type OpenBackground = Awaited<ReturnType<typeof openBackground>>;
