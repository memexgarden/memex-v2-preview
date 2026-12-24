/**
 * A user saves, checks and removes the own OpenRouter key. The database and
 * the code up to the address of the provider runtime are real. A local server
 * gives the answers of the provider runtime.
 */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Effect } from "effect";
import {
  afterAll,
  beforeAll,
  beforeEach,
  expect,
  it,
  onTestFinished,
} from "vitest";
import type { ApiKeyConnectionRequest } from "@app/common/features/ai-runtime/types";
import { ProviderRuntimeService } from "@app/common/features/ai-runtime/services/provider-runtime-service";
import { UsersStorage } from "@app/common/features/users/storage/users-storage";
import {
  createTestBackend,
  type TestBackend,
  type TestUser,
} from "../../core/tests/api";
import { createCaller } from "../../core/tests/leaving-caller";
import {
  manageOpenRouterKey,
  manageOpenRouterKeyOptions,
} from "../../ai-chat/handlers/manage-openrouter-key";
import { AIModelCatalogLogic } from "../../ai-model-catalog/logic/ai-model-catalog-logic";
import { AIModelCatalogStorage } from "../../ai-model-catalog/storage/ai-model-catalog-storage";
import { AiBillingLogic } from "../logic/ai-billing-logic";
import {
  createCredentials,
  saveAcceptedKey,
} from "../utils/test-open-router-credentials";
import {
  authenticatedModelBillingOptions as options,
  deleteOpenRouterCredential,
  getOpenRouterCredentialStatus,
  setOpenRouterCredential,
} from "./model-billing";

const KEY = "sk-or-v1-test-key-1234";
// The text that the provider runtime sends for a key that OpenRouter refuses.
const REJECTED = "openrouter rejected the supplied API key";

let backend: TestBackend;
let user: TestUser;

beforeAll(async () => {
  backend = await createTestBackend();
});
afterAll(() => backend.close());
beforeEach(async () => {
  user = await backend.createUser();
});

/** The provider runtime saves the key, or answers with `failure`. */
async function startRuntime(failure?: string) {
  const server = createServer(async (request, response) => {
    const chunks: Uint8Array[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const { billingCredential } = JSON.parse(
      Buffer.concat(chunks).toString(),
    ) as ApiKeyConnectionRequest;
    if (!failure) {
      await saveAcceptedKey(backend.serviceClient, user.id, billingCredential!);
    }
    response
      .writeHead(failure ? 400 : 200, { "Content-Type": "application/json" })
      .end(JSON.stringify(failure ? { error: failure } : { connection: {} }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function openCaller(failure?: string) {
  const serviceUrl = await startRuntime(failure);
  const catalogRefreshes: { userId: string }[] = [];
  const backgroundTasks: Promise<unknown>[] = [];
  const catalogs = new AIModelCatalogStorage({ db: backend.serviceClient });
  const caller = createCaller({
    backend,
    userId: user.id,
    buildDeps: (db) => ({
      backgroundTaskTracker: {
        track: ({ promise }: { promise: Promise<unknown> }) =>
          backgroundTasks.push(promise),
      },
      aiModelCatalogWorkflow: new AIModelCatalogLogic({
        storage: {
          aiModelCatalog: catalogs,
          openRouterCredentials: createCredentials(db),
        },
        services: {
          openRouter: { hasApiKey: () => false },
          modelCatalogWorker: {
            refresh: (params: { userId: string }) =>
              Effect.sync(() => {
                catalogRefreshes.push(params);
              }),
          },
        },
      } as never),
      modelBillingWorkflow: new AiBillingLogic({
        storage: {
          user: new UsersStorage({ storage: db }),
          openRouterCredentials: createCredentials(db),
        } as never,
        services: {
          providerRuntime: new ProviderRuntimeService({
            serviceUrl,
            internalToken: "test-token",
          }),
        },
      }),
    }),
  });
  return {
    ...caller,
    backgroundTasks,
    /** The worker loads the catalogs only when the database has none. */
    expectCatalogsFilled: async () => {
      expect(backgroundTasks).toHaveLength(1);
      await Promise.all(backgroundTasks);
      expect(catalogRefreshes).toEqual(
        (await catalogs.hasModelCatalogs()) ? [] : [{ userId: user.id }],
      );
    },
  };
}

async function readKeys() {
  const { rows } = await backend.db.query<{ status: string }>(
    `select status from public.model_provider_credentials
      where user_id = $1 and provider = 'openrouter'`,
    [user.id],
  );
  return rows.map(({ status }) => status);
}

const save = { action: "save", openRouterApiKey: ` ${KEY} ` } as const;

it("saves and removes the key and answers with the settings that show it", async () => {
  const { call, backgroundTasks, expectCatalogsFilled } = await openCaller();

  const saved = await call(
    manageOpenRouterKey,
    save,
    manageOpenRouterKeyOptions,
  );
  expect(saved).toMatchObject({
    settings: {
      aiChat: { config: { openRouterApiKeyStatus: { valid: true } } },
    },
  });
  expect(JSON.stringify(saved)).not.toContain(KEY);
  expect(await readKeys()).toEqual(["valid"]);
  await expectCatalogsFilled();

  const removed = await call(
    manageOpenRouterKey,
    { action: "remove" },
    manageOpenRouterKeyOptions,
  );
  expect(removed).toMatchObject({
    settings: { aiChat: { config: { openRouterApiKeyStatus: null } } },
  });
  expect(await readKeys()).toEqual([]);
  expect(backgroundTasks).toHaveLength(1);
});

it("answers each credential request with the stored status", async () => {
  const { call, backgroundTasks } = await openCaller();
  const status = () => call(getOpenRouterCredentialStatus, {}, options);

  expect(await status()).toMatchObject({ credential: { valid: false } });
  const saved = await call(setOpenRouterCredential, { apiKey: KEY }, options);
  expect(saved).toMatchObject({ credential: { valid: true } });
  expect(await status()).toEqual(saved);
  expect(backgroundTasks).toHaveLength(1);
  expect(await call(deleteOpenRouterCredential, {}, options)).toMatchObject({
    credential: { valid: false },
  });
  expect(await readKeys()).toEqual([]);
});

it.each([
  {
    name: "a key that OpenRouter rejects",
    input: save,
    body: {
      error: "OpenRouter rejected the provided key",
      message: "OpenRouter rejected the provided key",
      errorCode: "provider_key_invalid",
    },
  },
  {
    name: "an empty key",
    input: { action: "save", openRouterApiKey: " " } as const,
    body: {
      error: "An OpenRouter API key is required",
      message: "An OpenRouter API key is required",
      errorCode: "provider_key_invalid",
    },
  },
  {
    name: "an unknown action",
    input: { action: "rotate" } as never,
    body: {
      error: "Unsupported OpenRouter key action",
      message: "Unsupported OpenRouter key action",
    },
  },
])("answers $name with 400 and stores nothing", async ({ input, body }) => {
  const { call, backgroundTasks } = await openCaller(REJECTED);
  const response = (await call(
    manageOpenRouterKey,
    input,
    manageOpenRouterKeyOptions,
  )) as Response;

  expect(response.status).toBe(400);
  expect(await response.json()).toEqual(body);
  expect(await readKeys()).toEqual([]);
  expect(backgroundTasks).toEqual([]);
});

it("reports a provider runtime that fails, and does not call the key invalid", async () => {
  const { call } = await openCaller("database is closed");
  await expect(
    call(manageOpenRouterKey, save, manageOpenRouterKeyOptions),
  ).rejects.toThrow("Provider runtime returned 400");
  expect(await readKeys()).toEqual([]);
});

it("finishes a removal whose caller left", async () => {
  const { call, leaveDuringFirstAnswer } = await openCaller();
  await call(setOpenRouterCredential, { apiKey: KEY }, options);

  const left = await leaveDuringFirstAnswer(() =>
    call(manageOpenRouterKey, { action: "remove" }, manageOpenRouterKeyOptions),
  );
  left.release();

  expect(await left.outcome).toBe("answered");
  expect(await readKeys()).toEqual([]);
});
