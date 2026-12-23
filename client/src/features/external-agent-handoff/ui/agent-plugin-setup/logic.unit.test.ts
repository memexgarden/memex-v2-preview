// @vitest-environment happy-dom
import { expect, it, onTestFinished, vi } from "vitest";
import type { AiRuntimeConnection } from "@app/common/features/ai-runtime/types";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import type { ConnectProviderSubscription } from "@/features/ai-runtime/logic/types";
import { AgentPluginSetupLogic } from "./logic";

// Local account and execution from the provider runtime citation-repair capture.
const userId = "7f762a88-88b2-443a-8e35-ec70faf3d39c";
const executionId = "3bc0bac7-ff27-421b-8e87-7e9e81bcaa25";

async function setup() {
  const listeners = new Set<() => void>();
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  const user = { id: userId };
  const globalState: { user: typeof user | null } = { user };
  const emitDetached = vi.fn();
  const updateSettingConfig = vi.fn().mockResolvedValue(undefined);
  const refreshSettings = vi.fn().mockResolvedValue({});
  const submitSubscriptionCode = vi.fn().mockResolvedValue(undefined);
  const startExecution = vi
    .fn()
    .mockResolvedValue({ id: executionId, status: "running" });
  const next = vi.fn(() => new Promise<never>(() => {}));
  const release = vi.fn().mockResolvedValue({ done: true });
  const streamExecution = vi.fn<
    ExtUIContextType["bgModules"]["aiExecutions"]["streamExecution"]
  >(() => ({
    [Symbol.asyncIterator]() {
      return this;
    },
    next,
    return: release,
  }));
  type Modules = ExtUIContextType["bgModules"];
  type Global = ExtUIContextType["globalLogic"];
  const context: {
    globalState: typeof globalState;
    globalLogic: Pick<Global, "subscribe"> & {
      plugins: {
        settings: Pick<Global["plugins"]["settings"], "updateSettingConfig">;
      };
    };
    bgModules: {
      settings: Pick<Modules["settings"], "refreshSettings">;
      aiExecutions: Pick<
        Modules["aiExecutions"],
        "startExecution" | "streamExecution" | "submitSubscriptionCode"
      >;
      errorHandling: {
        events: Pick<Modules["errorHandling"]["events"], "emitDetached">;
      };
    };
  } = {
    globalState,
    globalLogic: { subscribe, plugins: { settings: { updateSettingConfig } } },
    bgModules: {
      settings: { refreshSettings },
      aiExecutions: { startExecution, streamExecution, submitSubscriptionCode },
      errorHandling: { events: { emitDetached } },
    },
  };
  const onConnected = vi.fn();
  const result = Promise.withResolvers<AiRuntimeConnection | null>();
  const cancel = vi.fn();
  const connectProviderSubscription = vi.fn<ConnectProviderSubscription>(
    () => ({ result: result.promise, cancel }),
  );
  const logic = new AgentPluginSetupLogic({
    initialInputs: {
      context: context as ExtUIContextType,
      source: "dashboard-ask",
      onConnected,
    },
    connectProviderSubscription,
  });
  await logic.initialize();
  onTestFinished(async () => {
    await logic.cleanup();
    vi.restoreAllMocks();
  });
  function signOut() {
    globalState.user = null;
    for (const listener of listeners) listener();
  }
  function connect() {
    result.resolve({ userId } as AiRuntimeConnection);
  }
  return {
    logic,
    signOut,
    connect,
    cancel,
    onConnected,
    emitDetached,
    streamExecution,
    next,
    release,
    connectProviderSubscription,
    submitSubscriptionCode,
    updateSettingConfig,
    refreshSettings,
  };
}

it("discards an old account's pending subscription", async () => {
  const t = await setup();
  t.logic.selectAgentPlugin("claude");
  t.signOut();
  t.connect();
  await t.connectProviderSubscription.mock.results[0].value.result;
  expect(t.cancel).toHaveBeenCalledOnce();
  expect(t.logic.state.step).toBe("select-provider");
});

it("Back releases a pending Grok stream without cancelling the execution", async () => {
  const t = await setup();
  t.logic.selectAgentPlugin("grok");
  t.connect();
  await vi.waitFor(() => expect(t.next).toHaveBeenCalledOnce());
  t.logic.returnToDestinationSelection();
  await vi.waitFor(() => expect(t.release).toHaveBeenCalledOnce());
  expect(t.streamExecution.mock.calls[0][2]?.signal?.aborted).toBe(true);
  expect(t.onConnected).not.toHaveBeenCalled();
});

it("reports subscription errors and preserves the retry step", async () => {
  const t = await setup();
  const error = new Error("The subscription connection could not be verified.");
  t.connectProviderSubscription.mockImplementationOnce(() => ({
    result: Promise.reject(error),
    cancel: t.cancel,
  }));
  t.logic.selectAgentPlugin("claude");
  await vi.waitFor(() =>
    expect(t.logic.state.connectionError).toBe(error.message),
  );
  expect(t.emitDetached).toHaveBeenCalledOnce();
  expect(t.logic.state.step).toBe("oauth-code");
});

it("finishes one submitted code after teardown without cancelling sign-in", async () => {
  const t = await setup();
  const write = Promise.withResolvers<void>();
  t.submitSubscriptionCode.mockReturnValue(write.promise);
  t.logic.selectAgentPlugin("claude");
  const now = new Date().toISOString();
  t.connectProviderSubscription.mock.calls[0][0].onCeremonyUpdate?.({
    id: crypto.randomUUID(),
    provider: "claude",
    status: "waiting_for_user",
    createdAt: now,
    updatedAt: now,
  });
  t.logic.setClaudeAuthorizationCode(crypto.randomUUID());
  const submitted = t.logic.submitClaudeAuthorizationCode();
  await t.logic.submitClaudeAuthorizationCode();
  await t.logic.cleanup();
  write.resolve();
  await submitted;
  t.connect();
  expect(t.submitSubscriptionCode).toHaveBeenCalledOnce();
  expect(t.cancel).not.toHaveBeenCalled();
  expect(t.onConnected).not.toHaveBeenCalled();
});

it("closes the reserved tab when the account changes during a preference write", async () => {
  const t = await setup();
  const write = Promise.withResolvers<void>();
  t.updateSettingConfig.mockReturnValue(write.promise);
  const tab = window.open("about:blank")!;
  Object.defineProperty(tab, "opener", { value: null, writable: true });
  vi.spyOn(tab.location, "replace").mockImplementation(() => {});
  const close = vi.spyOn(tab, "close");
  const open = vi.spyOn(window, "open").mockReturnValue(tab);
  t.logic.selectAgentPlugin("claude");
  t.connect();
  await vi.waitFor(() => expect(t.logic.state.step).toBe("choose-destination"));
  t.logic.connectWebApp();
  expect(open).toHaveBeenCalledOnce();
  t.signOut();
  write.resolve();
  await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(t.refreshSettings).not.toHaveBeenCalled();
  expect(t.onConnected).not.toHaveBeenCalled();
});
