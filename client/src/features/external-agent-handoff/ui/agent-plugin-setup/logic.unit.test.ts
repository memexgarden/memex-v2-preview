// @vitest-environment happy-dom
import { expect, it, onTestFinished, vi } from "vitest";
import type { AiRuntimeProvider } from "@app/common/features/ai-runtime/types";
import type { RpcContext } from "@/features/web-extension-rpc/types";
import {
  authUser,
  createAuthBackground,
} from "@/features/auth/utils/test-auth-background";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import {
  buildTestUser,
  setupGlobalUILogicTest,
} from "@/features/global-ui-state/ui/test-fixtures/global-ui-harness";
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

/** A tab for a site outside the app, which the test must not load. */
function externalTab(): Window {
  const tab = window.open("about:blank")!;
  // happy-dom has no setter for `opener`, but browsers do.
  Object.defineProperty(tab, "opener", { value: window, writable: true });
  vi.spyOn(tab.location, "replace").mockImplementation(() => {});
  return tab;
}

async function setup() {
  const settingsWrite = Promise.withResolvers<void>();
  const settingsReads: AbortSignal[] = [];
  const firstUser = buildTestUser();
  const authBackground = createAuthBackground({
    signedInAs: authUser(firstUser.id),
  });
  const { rpcClient, calls } = setupLazyRpcHarness();
  const { globalLogic, bgModules, services, capturedErrors } =
    await setupGlobalUILogicTest({
      initialUser: firstUser,
      remote: {
        auth: {
          getCurrentAuthUser: () => authBackground.logic.getCurrentAuthUser(),
        },
        settings: {
          updateSettings: async (settings: unknown) => {
            await settingsWrite.promise;
            return settings;
          },
          refreshSettings(this: { rpcContext: RpcContext }) {
            settingsReads.push(this.rpcContext.signal);
            return new Promise(() => {});
          },
        },
      },
    });
  await globalLogic.plugins.settings.syncFromUserProfile(firstUser);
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
    settingsWrite,
    settingsReads,
    sent,
    request,
    answer,
    connectSavedAccount,
    startSignIn,
    showUserCode,
    openWebApp,
    changeAccount: () => {
      const secondUser = buildTestUser({ id: "user-2" });
      authBackground.server.authUser = authUser(secondUser.id);
      globalLogic.acceptAuthenticatedUser(secondUser);
    },
  };
}

it("cancels an old account's pending sign-in", async () => {
  const t = await setup();
  await t.startSignIn();
  t.changeAccount();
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
  const tab = await t.openWebApp();
  expect(tab.closed).toBe(false);
  t.changeAccount();
  t.settingsWrite.resolve();
  await vi.waitFor(() => expect(tab.closed).toBe(true));
  expect(t.settingsReads).toHaveLength(0);
  expect(t.onConnected).not.toHaveBeenCalled();
});

it("Back cancels the settings read that waits for the plugin", async () => {
  const t = await setup();
  await t.openWebApp();
  t.settingsWrite.resolve();
  await vi.waitFor(() => expect(t.settingsReads).toHaveLength(1));
  expect(t.settingsReads[0].aborted).toBe(false);
  t.logic.returnToDestinationSelection();
  await vi.waitFor(() => expect(t.settingsReads[0].aborted).toBe(true));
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
  expect(tab.location.replace).toHaveBeenCalledWith(
    "https://example.com/device",
  );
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
