import { expect, it, onTestFinished, vi } from "vitest";
import type { DetachedWindowAPI } from "happy-dom";
import type { AiRuntimeProvider } from "@app/common/features/ai-runtime/types";
import { SETTINGS_CONFIG } from "@app/common/features/users/types";
import { hydrateUserSettingsFromStorage } from "@app/common/features/core/utils/settings/user-settings-serialization";
import type { RpcContext } from "@/features/web-extension-rpc/types";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import {
  holdCloudCalls,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import {
  CAPTURED_CEREMONY_ID,
  CAPTURED_CONNECTION_ID,
  CAPTURED_EXECUTION_ID,
  makeJsonResponse,
  sampleCeremony,
  sampleConnection,
  sampleExecution,
  setupLazyRpcHarness,
} from "@/features/ai-runtime/logic/test-provider-runtime-rpc-harness";
import { connectProviderSubscription } from "@/features/ai-runtime/utils/connect-provider-subscription";
import { AgentPluginSetupLogic } from "./logic";

const CEREMONY_PATH = `/connections/subscription/${CAPTURED_CEREMONY_ID}`;

/** A tab that takes the address of a site outside the app, but does not load it. */
function externalTab(): Window {
  const tab = window.open("about:blank")!;
  // happy-dom has no setter for `opener`, but browsers do.
  Object.defineProperty(tab, "opener", { value: window, writable: true });
  return tab;
}

/** The plugin setup of the first of two accounts, with the real settings. */
async function setup() {
  const app = await setupSharedReadApp();
  const { rpcClient, calls } = setupLazyRpcHarness();
  const { globalLogic, bgModules, uiServices: services, capturedErrors } = app;
  vi.stubGlobal("MutationObserver", window.MutationObserver);
  const { happyDOM } = window as typeof window & {
    happyDOM: DetachedWindowAPI;
  };
  happyDOM.settings.navigation.disableMainFrameNavigation = true;
  await globalLogic.plugins.settings.loadSettings();
  const settingsReads = vi.spyOn(
    app.modules.settings.remoteInterface,
    "refreshSettings",
  );
  const context: Pick<
    ExtUIContextType,
    "services" | "globalLogic" | "globalState"
  > & {
    bgModules: Pick<
      ExtUIContextType["bgModules"],
      "settings" | "errorHandling" | "aiExecutions"
    >;
  } = {
    services,
    globalLogic,
    get globalState() {
      return globalLogic.state;
    },
    bgModules: {
      settings: bgModules.settings,
      errorHandling: bgModules.errorHandling,
      aiExecutions: rpcClient.aiExecutions,
    },
  };
  const onConnected = vi.fn();
  const logic = new AgentPluginSetupLogic({
    initialInputs: {
      context: context as ExtUIContextType,
      source: "dashboard-ask",
      onConnected,
    },
    connectProviderSubscription,
  });
  await logic.initialize();
  onTestFinished(() => logic.cleanup());

  const sent = (path: string) => calls.filter(({ url }) => url.endsWith(path));
  async function request(path: string) {
    await vi.waitFor(() => expect(sent(path)).not.toHaveLength(0));
    return sent(path).at(-1)!;
  }
  async function answer(path: string, body: unknown, status?: number) {
    (await request(path)).resolve(makeJsonResponse(body, status));
  }
  async function connectSavedAccount(provider: AiRuntimeProvider) {
    const connection = {
      ...sampleConnection(),
      provider,
      authMode: "subscription",
    };
    await answer("/connections", { connections: [connection] });
    await answer(`/connections/${CAPTURED_CONNECTION_ID}/validate`, {
      connection,
    });
  }
  async function startSignIn() {
    logic.selectAgentPlugin("claude");
    await answer("/connections", { connections: [] });
    await answer("/connections/subscription/start", {
      ceremony: sampleCeremony(),
    });
    await request(CEREMONY_PATH);
  }
  async function showUserCode() {
    logic.selectAgentPlugin("chatgpt");
    await answer("/connections", { connections: [] });
    await answer("/connections/subscription/start", {
      ceremony: {
        ...sampleCeremony(),
        provider: "codex",
        verificationUrl: "https://example.com/device",
        userCode: "ABCD-1234",
      },
    });
    await vi.waitFor(() =>
      expect(logic.state.subscriptionCeremony?.userCode).toBe("ABCD-1234"),
    );
  }
  async function openWebApp() {
    logic.selectAgentPlugin("claude");
    await connectSavedAccount("claude");
    await vi.waitFor(() => expect(logic.state.step).toBe("choose-destination"));
    const tab = externalTab();
    const open = vi.spyOn(window, "open").mockReturnValueOnce(tab);
    onTestFinished(() => open.mockRestore());
    logic.connectWebApp();
    return tab;
  }
  return {
    logic,
    services,
    onConnected,
    capturedErrors,
    settingsReads,
    sent,
    request,
    answer,
    connectSavedAccount,
    startSignIn,
    showUserCode,
    openWebApp,
    failFirstSettingsRequests: (failures: number) => {
      const requests = { count: 0 };
      const send = app.cloud.call;
      vi.spyOn(app.cloud, "call").mockImplementation(async (name, ...rest) => {
        if (name === "get-current-user-settings") {
          requests.count += 1;
          if (requests.count <= failures) throw new Error("Network is down");
        }
        return send(name, ...rest);
      });
      return requests;
    },
    holdSettingsAnswer: () =>
      holdCloudCalls(app.cloud, "get-current-user-settings").next(),
    /** Holds the next save after each of its requests, until the last one. */
    holdNextSave: () => {
      app.storage.user.clearUserCache();
      const read = app.holdNext("user_profiles");
      return async () => {
        await read.reached;
        const write = app.holdNext("user_profiles");
        read.release();
        await write.reached;
        const readback = app.holdNext("user_profiles");
        write.release();
        await readback.reached;
        return readback;
      };
    },
    launchPreferences: async () => {
      const { rows } = await app.sql.query<{
        settings: Record<string, unknown>;
      }>(
        "select settings from public.user_profiles where id in ($1, $2) order by id = $1 desc",
        [app.firstUser.id, app.secondUser.id],
      );
      return rows.map(
        (row) =>
          hydrateUserSettingsFromStorage(row.settings).aiChat.config
            .externalAgentLaunchPreference,
      );
    },
    changeAccount: async () => {
      await app.switchTo(app.second);
      globalLogic.acceptAuthenticatedUser(app.secondUser);
    },
  };
}

it("cancels an old account's pending sign-in", async () => {
  const t = await setup();
  await t.startSignIn();
  await t.changeAccount();
  await t.request(`${CEREMONY_PATH}/cancel`);
  expect(t.logic.state.step).toBe("select-provider");
  expect(t.logic.state.selectedAgentPlugin).toBeNull();
});

it("Back releases a pending Grok stream without cancelling the execution", async () => {
  const t = await setup();
  t.logic.selectAgentPlugin("grok");
  await t.connectSavedAccount("grok");
  await t.answer("/executions", { execution: sampleExecution() });
  const stream = await t.request(`/executions/${CAPTURED_EXECUTION_ID}/stream`);
  expect(stream.signal?.aborted).toBe(false);
  t.logic.returnToDestinationSelection();
  await vi.waitFor(() => expect(stream.signal?.aborted).toBe(true));
  expect(t.sent("/cancel")).toHaveLength(0);
  expect(t.onConnected).not.toHaveBeenCalled();
});

it("reports a failed sign-in once and lets the user retry", async () => {
  const t = await setup();
  const error = "Subscription not found";
  t.logic.selectAgentPlugin("claude");
  await t.answer("/connections", { connections: [] });
  await t.answer("/connections/subscription/start", { error }, 404);
  await vi.waitFor(() => expect(t.logic.state.connectionError).toBe(error));
  expect(t.capturedErrors).toHaveLength(1);
  expect(t.logic.state.step).toBe("oauth-code");
  t.logic.retryLogin();
  await vi.waitFor(() => expect(t.sent("/connections")).toHaveLength(2));
  expect(t.logic.state.connectionError).toBeNull();
});

it("finishes one submitted code after teardown without cancelling the sign-in", async () => {
  const t = await setup();
  await t.startSignIn();
  t.logic.setClaudeAuthorizationCode(crypto.randomUUID());
  const submitted = t.logic.submitClaudeAuthorizationCode();
  await t.logic.submitClaudeAuthorizationCode();
  const code = await t.request(`${CEREMONY_PATH}/code`);
  await t.logic.cleanup();
  expect(code.signal).toBeUndefined();
  code.resolve(makeJsonResponse({}));
  await submitted;
  expect(t.sent("/code")).toHaveLength(1);
  expect(t.sent("/cancel")).toHaveLength(0);
});

it("closes the reserved tab when the account changes during a preference write", async () => {
  const t = await setup();
  const { externalAgentLaunchPreference: unchanged } =
    SETTINGS_CONFIG.aiChat.config;
  const stored = t.holdNextSave();
  const tab = await t.openWebApp();
  const save = await stored();
  expect(tab.closed).toBe(false);
  await t.changeAccount();
  save.release();
  await vi.waitFor(() => expect(tab.closed).toBe(true));
  expect(await t.launchPreferences()).toEqual([
    { provider: "claude", destination: "web" },
    unchanged,
  ]);
  expect(t.settingsReads).not.toHaveBeenCalled();
  expect(t.onConnected).not.toHaveBeenCalled();
});

it("Back cancels the settings read that waits for the plugin", async () => {
  const t = await setup();
  const answer = t.holdSettingsAnswer();
  await t.openWebApp();
  await answer;
  const [read] = t.settingsReads.mock.contexts as { rpcContext: RpcContext }[];
  expect(read.rpcContext.signal.aborted).toBe(false);
  t.logic.returnToDestinationSelection();
  await vi.waitFor(() => expect(read.rpcContext.signal.aborted).toBe(true));
  expect(t.logic.state.step).toBe("choose-destination");
});

it("keeps the tab and the wait when one settings read fails", async () => {
  const t = await setup();
  const requests = t.failFirstSettingsRequests(1);
  const tab = await t.openWebApp();
  await vi.waitFor(() => expect(requests.count).toBe(3), 4_000);

  expect(t.logic.state.step).toBe("plugin-waiting");
  expect(tab.closed).toBe(false);
  expect(t.logic.state.connectionError).toBeNull();
  expect(t.capturedErrors).toEqual([]);
});

it("closes the tab when the settings reads keep failing", async () => {
  const t = await setup();
  const requests = t.failFirstSettingsRequests(Infinity);
  const tab = await t.openWebApp();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const setTimer = vi.spyOn(globalThis, "setTimeout");
  onTestFinished(() => {
    setTimer.mockRestore();
    vi.useRealTimers();
  });
  for (let failed = 1; failed <= 5; failed += 1) {
    await expect.poll(() => requests.count).toBe(failed);
    // The test database sets timers too, so wait for the timer of this retry.
    const wait = 1_000 * 2 ** (failed - 1);
    await expect
      .poll(() => setTimer.mock.calls.some(([, delay]) => delay === wait))
      .toBe(true);
    expect(tab.closed).toBe(false);
    await vi.advanceTimersByTimeAsync(wait);
  }
  await expect.poll(() => tab.closed).toBe(true);

  expect(requests.count).toBe(6);
  expect(t.logic.state).toMatchObject({
    step: "choose-destination",
    connectionError: "Network is down",
  });
  expect(t.capturedErrors).toHaveLength(1);
});

it("copies the code and opens the sign-in page with one user activation", async () => {
  const t = await setup();
  await t.showUserCode();
  const tab = externalTab();
  // The browser refuses a copy after `window.open` has used the click.
  let activated = true;
  let copied = "";
  vi.spyOn(t.services.clipboard, "copyText").mockImplementation(
    async (text) => {
      if (!activated) throw new DOMException("Refused", "NotAllowedError");
      copied = text;
    },
  );
  const open = vi.spyOn(window, "open").mockImplementation(() => {
    activated = false;
    return tab;
  });
  onTestFinished(() => open.mockRestore());
  await t.logic.continueSubscriptionLogin();
  expect(copied).toBe("ABCD-1234");
  expect(tab.location.href).toBe("https://example.com/device");
  expect(tab.closed).toBe(false);
  expect(t.logic.state.step).toBe("oauth-waiting");
});

it("asks for pop-ups when the login window is blocked and the copy fails", async () => {
  const t = await setup();
  await t.showUserCode();
  vi.spyOn(t.services.clipboard, "copyText").mockRejectedValue(
    new Error("Copy refused"),
  );
  const open = vi.spyOn(window, "open").mockReturnValue(null);
  onTestFinished(() => open.mockRestore());
  await t.logic.continueSubscriptionLogin();
  expect(t.logic.state.connectionError).toBe(
    "Allow pop-ups for Memex, then press Continue again.",
  );
});
