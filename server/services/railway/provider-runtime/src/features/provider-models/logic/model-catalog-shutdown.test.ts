import { existsSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AiRuntimeConnection } from "@app/common/features/ai-runtime/types";
import type { ReplaceModelCatalogParams } from "../../provider-state/types";
import { ProviderConnectionsLogic } from "../../subscription-auth/logic/provider-connections-logic";
import type { SubscriptionCredentialLease } from "../../subscription-auth/types";
import { ProviderModelCatalog } from "../utils/provider-model-catalog";
import { ScriptedProcessExecutor } from "../utils/test-scripted-process";
import { ModelCatalogRefreshLogic } from "./model-catalog-refresh-logic";

const SHUTDOWN = "Provider runtime is shutting down";

beforeEach(() => {
  vi.stubGlobal("fetch", () => {
    throw new Error("This test must not use the network");
  });
});
afterEach(() => vi.unstubAllGlobals());

/** The real discovery of an account whose provider process never answers. */
function setup({
  provider,
  authMode,
}: Pick<AiRuntimeConnection, "provider" | "authMode">) {
  const connection = {
    id: "connection-1",
    userId: "user-1",
    provider,
    authMode,
    status: "connected",
    metadata: {},
  } as AiRuntimeConnection;
  const stored = { connection, credential: "key" };
  const saved: ReplaceModelCatalogParams[] = [];
  const leaseLog: string[] = [];
  const record = (step: string) => async () => void leaseLog.push(step);
  const processes = new ScriptedProcessExecutor({});
  const catalog = new ProviderModelCatalog(processes, {
    codex: "codex-bin",
    claude: "claude-bin",
    grok: "grok-bin",
    muse: "muse-bin",
    kimi: "kimi-bin",
    qwen: "qwen-bin",
  });
  const connections = new ProviderConnectionsLogic({
    storage: { getConnectionCredential: async () => stored },
    listModels: (params) => catalog.list(params),
    acquireCredentials: async (): Promise<SubscriptionCredentialLease> => ({
      ...stored,
      path: "/native/home",
      signal: new AbortController().signal,
      flush: record("flush"),
      confirmValidation: record("confirmValidation"),
      requireReauthentication: record("requireReauthentication"),
      close: record("close"),
    }),
  } as Partial<
    ConstructorParameters<typeof ProviderConnectionsLogic>[0]
  > as ConstructorParameters<typeof ProviderConnectionsLogic>[0]);
  const logic = new ModelCatalogRefreshLogic({
    storage: {
      aiRuntime: {
        getConnection: async () => connection,
        replaceConnectionModelCatalog: async (
          params: ReplaceModelCatalogParams,
        ) => {
          saved.push(params);
          return true;
        },
      },
    } as ConstructorParameters<typeof ModelCatalogRefreshLogic>[0]["storage"],
    discover: (account, signal) =>
      connections.discoverModels({ ...account, signal }),
  });
  const account = { userId: "user-1", connectionId: "connection-1" };
  return { account, leaseLog, logic, processes, saved };
}

it("ends a running and a queued discovery at shutdown without a saved failure", async () => {
  const { account, logic, processes, saved } = setup({
    provider: "grok",
    authMode: "api_key",
  });
  const running = expect(logic.initializeConnection(account)).rejects.toThrow(
    SHUTDOWN,
  );
  const queued = expect(
    logic.initializeConnection({ ...account, connectionId: "connection-2" }),
  ).rejects.toThrow(SHUTDOWN);
  await vi.waitFor(() => expect(processes.running).toBe(1));
  const home = processes.launches[0].env.GROK_HOME;
  expect(existsSync(home)).toBe(true);

  await logic.stop();
  expect(processes.running).toBe(0);
  expect(processes.launches).toHaveLength(1);
  expect(existsSync(home)).toBe(false);
  expect(logic.hasActiveWork()).toBe(false);
  expect(saved).toEqual([]);
  await Promise.all([running, queued]);
});

it("returns the credential of a subscription before shutdown continues", async () => {
  const { account, leaseLog, logic, processes, saved } = setup({
    provider: "codex",
    authMode: "subscription",
  });
  const running = expect(logic.initializeConnection(account)).rejects.toThrow(
    SHUTDOWN,
  );
  await vi.waitFor(() => expect(processes.running).toBe(1));

  await logic.stop();
  expect(processes.running).toBe(0);
  expect(leaseLog).toEqual(["flush", "close"]);
  expect(saved).toEqual([]);
  await running;
});

it("saves the failure of a discovery that ends by itself", async () => {
  const { account, logic, processes, saved } = setup({
    provider: "grok",
    authMode: "api_key",
  });
  vi.spyOn(processes, "start").mockRejectedValue(new Error("spawn ENOENT"));
  await expect(logic.initializeConnection(account)).rejects.toThrow(
    "spawn ENOENT",
  );
  expect(saved).toMatchObject([
    { catalog: { refreshState: "failed", lastError: "spawn ENOENT" } },
  ]);
});
