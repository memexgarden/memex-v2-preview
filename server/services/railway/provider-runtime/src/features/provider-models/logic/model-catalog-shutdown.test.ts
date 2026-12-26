import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  it,
  vi,
} from "vitest";
import { RuntimeEncryption } from "../../core/utils/encryption";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import { AiRuntimeStorage } from "../../provider-state/storage/ai-runtime-storage";
import type { CreateConnectionParams } from "../../provider-state/types";
import { SubscriptionCredentialFiles } from "../../provider-state/utils/subscription-credential-files";
import { openIsolatedDatabase } from "../../provider-state/utils/test-isolated-database";
import { ProviderConnectionsLogic } from "../../subscription-auth/logic/provider-connections-logic";
import { SubscriptionCredentialLogic } from "../../subscription-auth/logic/subscription-credential-logic";
import { ProviderModelCatalog } from "../utils/provider-model-catalog";
import { ScriptedProcessExecutor } from "../utils/test-scripted-process";
import { ModelCatalogRefreshLogic } from "./model-catalog-refresh-logic";

// Each test uses a real database, which is slow on a loaded machine.
vi.setConfig({ testTimeout: 20_000 });

const SHUTDOWN = "Provider runtime is shutting down";
const encryption = new RuntimeEncryption("model-catalog-shutdown-test");

let database: Awaited<ReturnType<typeof openIsolatedDatabase>>;
let authRoot: string;

beforeAll(async () => {
  database = await openIsolatedDatabase();
}, 60_000);
afterAll(() => database?.close());

beforeEach(async () => {
  authRoot = await mkdtemp(join(tmpdir(), "memex-discovery-test-"));
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.stubGlobal("fetch", () => {
    throw new Error("This test must not use the network");
  });
});
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await rm(authRoot, { recursive: true, force: true });
});

const codexBundle = (content: string) =>
  JSON.stringify({
    version: 1,
    files: [
      { path: "auth.json", content: Buffer.from(content).toString("base64") },
    ],
  });
const codexFile = (refreshToken: string) =>
  JSON.stringify({
    tokens: { access_token: "access", refresh_token: refreshToken },
  });

/** Discovery on a real database. Only the provider process is scripted, and it never answers. */
async function setup() {
  const userId = await database.createUser();
  const storage = new AiRuntimeStorage({ db: database.db, encryption });
  const processes = new ScriptedProcessExecutor({});
  const started = Promise.withResolvers<void>();
  const start = processes.start.bind(processes);
  vi.spyOn(processes, "start").mockImplementation(async (spec) => {
    const handle = await start(spec);
    started.resolve();
    return handle;
  });
  const catalog = new ProviderModelCatalog(processes, {
    codex: "codex-bin",
    claude: "claude-bin",
    grok: "grok-bin",
    muse: "muse-bin",
    kimi: "kimi-bin",
    qwen: "qwen-bin",
  });
  const credentials = new SubscriptionCredentialLogic({
    storage,
    files: new SubscriptionCredentialFiles(authRoot, encryption),
    refresher: { refresh: vi.fn() },
  });
  const connections = new ProviderConnectionsLogic({
    storage,
    listModels: (params) => catalog.list(params),
    acquireCredentials: (params) => credentials.acquire(params),
  } as Partial<
    ConstructorParameters<typeof ProviderConnectionsLogic>[0]
  > as ConstructorParameters<typeof ProviderConnectionsLogic>[0]);
  const logic = new ModelCatalogRefreshLogic({
    storage: { aiRuntime: storage } as ConstructorParameters<
      typeof ModelCatalogRefreshLogic
    >[0]["storage"],
    discover: (account, signal) =>
      connections.discoverModels({ ...account, signal }),
  });
  const connect = async (
    account: Pick<
      CreateConnectionParams,
      "provider" | "authMode" | "credential"
    >,
  ) => {
    const created = await runRuntimeEffect(
      storage.createConnection({
        userId,
        displayName: "Test account",
        capabilities: {} as CreateConnectionParams["capabilities"],
        ...account,
      }),
    );
    return { userId, connectionId: created.id };
  };
  const initialize = (account: { userId: string; connectionId: string }) =>
    runRuntimeEffect(logic.initializeConnection(account));
  const shutDown = () => {
    logic.stop();
    return runRuntimeEffect(logic.awaitDiscoveries());
  };
  return {
    connect,
    connections,
    initialize,
    logic,
    processes,
    started: started.promise,
    shutDown,
  };
}

async function storedConnection(connectionId: string) {
  const [row] = await database.query<{
    status: string;
    runtime_metadata: { modelCatalog?: unknown };
    credential_ciphertext: string;
    credential_iv: string;
  }>(
    "select status, runtime_metadata, credential_ciphertext, credential_iv from public.ai_runtime_connections where id = $1",
    [connectionId],
  );
  return {
    status: row.status,
    modelCatalog: row.runtime_metadata.modelCatalog,
    credential: encryption.decryptText({
      ciphertext: row.credential_ciphertext,
      iv: row.credential_iv,
    }),
  };
}

const GROK = {
  provider: "grok",
  authMode: "api_key",
  credential: "key",
} as const;

it("ends a running and a queued discovery at shutdown without a saved failure", async () => {
  const { connect, initialize, logic, processes, started, shutDown } =
    await setup();
  const [first, second] = [await connect(GROK), await connect(GROK)];
  const running = expect(initialize(first)).rejects.toThrow(SHUTDOWN);
  const queued = expect(initialize(second)).rejects.toThrow(SHUTDOWN);
  await started;
  expect(processes.running).toBe(1);
  const home = processes.launches[0].env.GROK_HOME;
  expect(existsSync(home)).toBe(true);

  await shutDown();
  expect(processes.running).toBe(0);
  expect(processes.launches).toHaveLength(1);
  expect(existsSync(home)).toBe(false);
  expect(logic.hasActiveWork()).toBe(false);
  for (const { connectionId } of [first, second]) {
    expect(await storedConnection(connectionId)).toEqual({
      status: "connected",
      modelCatalog: undefined,
      credential: "key",
    });
  }
  await Promise.all([running, queued]);
});

it("saves a rotated credential and removes its home before shutdown continues", async () => {
  const { connect, initialize, logic, processes, started, shutDown } =
    await setup();
  const account = await connect({
    provider: "codex",
    authMode: "subscription",
    credential: codexBundle(codexFile("first")),
  });
  const running = expect(initialize(account)).rejects.toThrow(SHUTDOWN);
  await started;
  expect(processes.running).toBe(1);
  const home = processes.launches[0].env.CODEX_HOME;
  await writeFile(join(home, "auth.json"), codexFile("rotated"));

  await shutDown();
  expect(processes.running).toBe(0);
  expect(existsSync(home)).toBe(false);
  expect(await storedConnection(account.connectionId)).toEqual({
    status: "connected",
    modelCatalog: undefined,
    credential: codexBundle(codexFile("rotated")),
  });
  await running;
});

it("stops the provider before it removes the login when the caller leaves", async () => {
  const { connect, connections, processes, started } = await setup();
  const account = await connect({
    provider: "codex",
    authMode: "subscription",
    credential: codexBundle(codexFile("first")),
  });
  const caller = new AbortController();
  const running = runRuntimeEffect(
    connections.discoverModels({
      ...account,
      signal: new AbortController().signal,
    }),
    { signal: caller.signal },
  ).catch(() => undefined);
  await started;
  const home = processes.launches[0].env.CODEX_HOME;
  await writeFile(join(home, "auth.json"), codexFile("rotated"));

  caller.abort();
  await running;

  expect(processes.running).toBe(0);
  expect(existsSync(home)).toBe(false);
  expect(await storedConnection(account.connectionId)).toMatchObject({
    credential: codexBundle(codexFile("rotated")),
  });
});

it("saves the failure of a discovery that ends by itself", async () => {
  const { connect, initialize, logic, processes } = await setup();
  const account = await connect(GROK);
  vi.spyOn(processes, "start").mockRejectedValue(new Error("spawn ENOENT"));
  await expect(initialize(account)).rejects.toThrow("spawn ENOENT");
  expect(await storedConnection(account.connectionId)).toMatchObject({
    modelCatalog: { refreshState: "failed", lastError: "spawn ENOENT" },
  });
});
