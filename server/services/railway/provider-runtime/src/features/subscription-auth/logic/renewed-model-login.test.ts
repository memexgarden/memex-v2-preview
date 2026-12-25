import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { RuntimeEncryption } from "../../core/utils/encryption";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import { ProviderModelCatalog } from "../../provider-models/utils/provider-model-catalog";
import {
  ScriptedProcessExecutor,
  type ProcessScript,
} from "../../provider-models/utils/test-scripted-process";
import { AiRuntimeStorage } from "../../provider-state/storage/ai-runtime-storage";
import type { CreateConnectionParams } from "../../provider-state/types";
import { openIsolatedDatabase } from "../../provider-state/utils/test-isolated-database";
import { ProviderConnectionsLogic } from "./provider-connections-logic";

// Each test uses a real database, which is slow on a loaded machine.
vi.setConfig({ testTimeout: 20_000 });

const encryption = new RuntimeEncryption("renewed-model-login-test");
const LISTS_MODELS = { lines: ["grok-a"], exitCode: 0 };
const FAILS = { lines: ["no models"], exitCode: 1 };

let database: Awaited<ReturnType<typeof openIsolatedDatabase>>;

beforeAll(async () => {
  database = await openIsolatedDatabase();
}, 60_000);
afterAll(() => database?.close());
afterEach(() => {
  vi.restoreAllMocks();
});

/** The login file as the CLI of the provider writes it. */
const LOGINS = {
  grok: {
    path: "auth.json",
    content: (token: string) =>
      JSON.stringify({ "https://auth.x.ai::client": { key: token } }),
  },
  kimi: {
    path: "credentials/kimi-code.json",
    content: (token: string) => JSON.stringify({ access_token: token }),
  },
};
const bundle = (provider: keyof typeof LOGINS, token: string) => {
  const { path, content } = LOGINS[provider];
  return JSON.stringify({
    version: 1,
    files: [
      { path: "config.toml", content: btoa("theme") },
      { path, content: btoa(content(token)) },
    ],
  });
};

/** One account, and the discovery of its models. Only the provider command is scripted. */
async function setup(params: {
  provider: keyof typeof LOGINS;
  prints: { lines: string[]; exitCode: number };
  /** What the provider command does in its home. */
  inHome: (home: string) => Promise<void>;
  db?: typeof database.db;
}) {
  const { provider, prints } = params;
  const logger = new MemoryLoggerService();
  const userId = await database.createUser();
  const stored = {
    first: `login-${randomUUID()}`,
    renewed: `login-${randomUUID()}`,
  };
  const { id } = await runRuntimeEffect(
    new AiRuntimeStorage({ db: database.db, encryption }).createConnection({
      userId,
      provider,
      authMode: "subscription",
      displayName: "Test account",
      capabilities: {} as CreateConnectionParams["capabilities"],
      credential: bundle(provider, stored.first),
    }),
  );
  const script: ProcessScript = {
    prints: {
      exitCode: prints.exitCode,
      lines: prints.lines.map((line) => ({ channel: "stdout", line })),
    },
  };
  const processes = new ScriptedProcessExecutor(script);
  const start = processes.start.bind(processes);
  vi.spyOn(processes, "start").mockImplementation(async (spec) => {
    await params.inHome(spec.cwd);
    return start(spec);
  });
  const catalog = new ProviderModelCatalog(processes, {
    codex: "codex-bin",
    claude: "claude-bin",
    grok: "grok-bin",
    muse: "muse-bin",
    kimi: "kimi-bin",
    qwen: "qwen-bin",
  });
  const connections = new ProviderConnectionsLogic({
    logger,
    storage: new AiRuntimeStorage({
      db: params.db ?? database.db,
      encryption,
    }),
    listModels: (request) => catalog.list(request),
  } as Partial<
    ConstructorParameters<typeof ProviderConnectionsLogic>[0]
  > as ConstructorParameters<typeof ProviderConnectionsLogic>[0]);
  const discover = () =>
    runRuntimeEffect(
      connections.discoverModels({
        userId,
        connectionId: id,
        signal: new AbortController().signal,
      }),
    );
  const read = async () => {
    const [row] = await database.query<{
      status: string;
      ciphertext: string;
      iv: string;
    }>(
      "select status, credential_ciphertext as ciphertext, credential_iv as iv from public.ai_runtime_connections where id = $1",
      [id],
    );
    const { files } = JSON.parse(encryption.decryptText(row)) as {
      files: { path: string; content: string }[];
    };
    return {
      status: row.status,
      files: Object.fromEntries(
        files.map(({ path, content }) => [path, atob(content)]),
      ),
    };
  };
  return { discover, id, logger, processes, read, stored };
}

const holds = (provider: keyof typeof LOGINS, token: string) => ({
  status: "connected",
  files: {
    "config.toml": "theme",
    [LOGINS[provider].path]: LOGINS[provider].content(token),
  },
});

/** The whole entry, so that it cannot hold a part of the login. */
const notSaved = (connectionId: string, reason: string) => ({
  level: "warn",
  message: "Renewed login not saved",
  fields: { connectionId, provider: "grok", reason },
});

const write =
  (provider: keyof typeof LOGINS, content: () => string) => (home: string) =>
    writeFile(join(home, LOGINS[provider].path), content());

it("saves the Grok login that the model discovery renewed", async () => {
  const account = await setup({
    provider: "grok",
    prints: LISTS_MODELS,
    inHome: async (home) => {
      await write("grok", () => LOGINS.grok.content(account.stored.renewed))(
        home,
      );
      await writeFile(join(home, "models-cache.json"), "cache");
    },
  });

  expect(await account.discover()).toMatchObject([{ id: "grok-a" }]);

  expect(await account.read()).toEqual(holds("grok", account.stored.renewed));
  expect(existsSync(account.processes.launches[0].cwd)).toBe(false);
  expect(account.logger.entries).toEqual([]);
});

it("saves the renewed Kimi login when the discovery fails", async () => {
  const account = await setup({
    provider: "kimi",
    prints: FAILS,
    inHome: write("kimi", () => LOGINS.kimi.content(account.stored.renewed)),
  });

  await expect(account.discover()).rejects.toThrow(
    "Kimi model discovery ended without a response",
  );

  expect(await account.read()).toEqual(holds("kimi", account.stored.renewed));
});

it("saves the renewed login after a lost connection to the database", async () => {
  let saves = 0;
  const account = await setup({
    provider: "grok",
    prints: LISTS_MODELS,
    inHome: write("grok", () => LOGINS.grok.content(account.stored.renewed)),
    db: database.connect(async (request) => {
      if (request.method === "PATCH" && ++saves === 1)
        throw new TypeError("fetch failed");
      return database.answer(request);
    }),
  });

  await account.discover();

  expect(saves).toBe(2);
  expect(await account.read()).toEqual(holds("grok", account.stored.renewed));
});

it("reports a renewed login that the database does not store", async () => {
  const account = await setup({
    provider: "grok",
    prints: LISTS_MODELS,
    inHome: write("grok", () => LOGINS.grok.content(account.stored.renewed)),
    db: database.connect(async (request) => {
      if (request.method === "PATCH") throw new TypeError("fetch failed");
      return database.answer(request);
    }),
  });

  await expect(account.discover()).rejects.toThrow("fetch failed");
});

it("does not replace the login of a newer change", async () => {
  const newer = `login-${randomUUID()}`;
  const account = await setup({
    provider: "grok",
    prints: LISTS_MODELS,
    inHome: async (home) => {
      const { ciphertext, iv } = encryption.encryptText(bundle("grok", newer));
      await database.query(
        "update public.ai_runtime_connections set credential_ciphertext = $2, credential_iv = $3 where id = $1",
        [account.id, ciphertext, iv],
      );
      await write("grok", () => LOGINS.grok.content(account.stored.renewed))(
        home,
      );
    },
  });

  await account.discover();

  expect(await account.read()).toEqual(holds("grok", newer));
  expect(account.logger.entries).toEqual([
    notSaved(account.id, "The connection changed"),
  ]);
});

it.each([
  ["removes its login file", "were removed", (file: string) => rm(file)],
  [
    "empties its login file",
    "are invalid",
    (file: string) => writeFile(file, "{}"),
  ],
])(
  "keeps the stored login when the command %s",
  async (_name, fault, change) => {
    const account = await setup({
      provider: "grok",
      prints: LISTS_MODELS,
      inHome: (home) => change(join(home, LOGINS.grok.path)),
    });

    await account.discover();

    expect(await account.read()).toEqual(holds("grok", account.stored.first));
    expect(account.logger.entries).toEqual([
      notSaved(account.id, `grok subscription credentials ${fault}`),
    ]);
  },
);
