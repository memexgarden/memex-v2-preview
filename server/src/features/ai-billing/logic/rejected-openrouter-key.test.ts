/**
 * OpenRouter rejects the key of a user, also when the caller left before.
 * The database and all code up to the OpenRouter address are real. A local
 * server gives the answer that OpenRouter gave to an invalid key on 2026-12-24.
 */
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import {
  afterAll,
  beforeAll,
  beforeEach,
  expect,
  it,
  onTestFinished,
} from "vitest";
import { AI_PROVIDER_GATEWAY_HEADERS } from "@app/common/features/entitlements/types";
import { OpenRouterCredentialStore } from "@app/common/features/entitlements/utils/open-router-credentials";
import { ProviderCredentialLogic } from "@app/common/features/provider-credentials/logic/provider-credential-logic";
import { ProviderCredentialCryptoService } from "@app/common/features/provider-credentials/services/provider-credential-crypto-service";
import { ProviderCredentialStorage } from "@app/common/features/provider-credentials/storage/provider-credential-storage";
import { maskOpenRouterApiKey } from "@app/common/features/core/utils/settings/open-router-key-status";
import { UsersStorage } from "@app/common/features/users/storage/users-storage";
import type { BackendDatabaseClient } from "../../core/database/database";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import {
  createTestBackend,
  type TestBackend,
  type TestUser,
} from "../../core/tests/api";
import { createCaller } from "../../core/tests/leaving-caller";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { OpenRouterChatLogic } from "../../open-router/logic/open-router-chat-logic";
import { OpenRouterService } from "../../open-router/services/open-router-service";
import {
  aiProviderGateway,
  aiProviderGatewayOptions,
} from "../handlers/ai-provider-gateway";
import { createDirectOpenRouterBillingGateway } from "../utils/direct-open-router-billing";
import { AiProviderGatewayLogic } from "./ai-provider-gateway-logic";

const MODEL_ID = "mistralai/mistral-nemo";
const ENCRYPTION_KEY = randomUUID();
const REJECTED_KEY_ANSWER =
  '{"error":{"message":"Missing Authentication header","code":401}}';

let backend: TestBackend;
let user: TestUser;

function createCredentials(db: BackendDatabaseClient) {
  const crypto = new ProviderCredentialCryptoService({
    encryptionKey: ENCRYPTION_KEY,
    encryptionKeyName: "ENCRYPTION_KEY",
  });
  return new OpenRouterCredentialStore({
    db,
    crypto,
    credentials: new ProviderCredentialLogic({
      storage: new ProviderCredentialStorage({ db, provider: "openrouter" }),
      crypto,
      createKeyHint: maskOpenRouterApiKey,
    }),
  });
}

beforeAll(async () => {
  backend = await createTestBackend();
});

afterAll(() => backend.close());

beforeEach(async () => {
  user = await backend.createUser();
  const billing = await createCredentials(
    backend.serviceClient,
  ).prepareCredential(`test-${randomUUID()}`);
  // The provider runtime saves an accepted key with this function.
  const { error } = await backend.serviceClient.rpc(
    "save_openrouter_credential",
    {
      p_user_id: user.id,
      p_billing_ciphertext: billing.ciphertext,
      p_billing_iv: billing.iv,
      p_key_hint: billing.keyHint,
      p_runtime_ciphertext: billing.ciphertext,
      p_runtime_iv: billing.iv,
      p_runtime_hint: billing.keyHint,
      p_capabilities: {},
    },
  );
  if (error) throw error;
});

async function readKeyStatus() {
  const { rows } = await backend.db.query<{ status: string }>(
    `select status from public.model_provider_credentials
      where user_id = $1 and provider = 'openrouter'`,
    [user.id],
  );
  return rows.map(({ status }) => status);
}

/** OpenRouter, which holds its answer until `reject` and rejects each key. */
async function startOpenRouter() {
  const asked = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<void>();
  const server = createServer((_request, response) => {
    asked.resolve();
    void answer.promise.then(() =>
      response
        .writeHead(401, { "Content-Type": "application/json" })
        .end(REJECTED_KEY_ANSWER),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  onTestFinished(() => {
    answer.resolve();
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address() as AddressInfo;
  return {
    asked: asked.promise,
    reject: () => answer.resolve(),
    service: new OpenRouterService({
      apiKey: "server-key",
      chatCompletionsUrl: `http://127.0.0.1:${port}/chat/completions`,
    }),
  };
}

function createChat(
  db: BackendDatabaseClient,
  openRouterChat: OpenRouterService,
) {
  return new OpenRouterChatLogic({
    storage: {},
    services: { openRouterChat },
    billingGateway: createDirectOpenRouterBillingGateway({
      users: new UsersStorage({ storage: db }),
      credentials: createCredentials(db),
    }),
  });
}

function openCaller(openRouterChat: OpenRouterService) {
  return createCaller({
    backend,
    userId: user.id,
    buildDeps: (db) => ({ chat: createChat(db, openRouterChat) }),
  });
}

function chatWithOwnKey(_input: object, deps: FunctionHandlerDeps) {
  const { chat, request } = deps as unknown as {
    chat: OpenRouterChatLogic;
    request: Request;
  };
  const work = chat.chat({
    model: { primary: MODEL_ID, fallback: MODEL_ID },
    disableFallback: true,
    messages: [{ role: "user", content: "Reply with the word: ok" }],
    signal: request.signal,
    billingContext: {
      billingScope: "user_action",
      userId: user.id,
      modelSelection: {
        kind: "custom",
        modelId: MODEL_ID,
        fundingSource: "byok",
      },
    },
  });
  return runBoundaryEffect(work, { signal: request.signal });
}

it("records a rejected key before the call of a caller that left ends", async () => {
  const openRouter = await startOpenRouter();
  const caller = openCaller(openRouter.service);
  const events: string[] = [];
  const call = caller.call(chatWithOwnKey, {}, {}).finally(() => {
    events.push("ended");
  });
  await openRouter.asked;
  const left = await caller.leaveDuringFirstAnswer(() => {
    openRouter.reject();
    return call;
  });
  expect(await readKeyStatus()).toEqual(["invalid"]);
  events.push("released");
  left.release();

  expect(await left.outcome).toBeInstanceOf(Error);
  expect(events).toEqual(["released", "ended"]);
  expect(caller.queries).toEqual([
    "GET /rest/v1/model_provider_credentials",
    "POST /rest/v1/rpc/invalidate_openrouter_credential",
  ]);
});

it("tells a caller that stays that the key was rejected", async () => {
  const openRouter = await startOpenRouter();
  openRouter.reject();
  await expect(
    openCaller(openRouter.service).call(chatWithOwnKey, {}, {}),
  ).rejects.toMatchObject({ errorCode: "provider_key_invalid", status: 402 });
  expect(await readKeyStatus()).toEqual(["invalid"]);
});

it.each([
  {
    name: "a rejected key",
    model: MODEL_ID,
    status: 402,
    error: { code: "provider_key_invalid" },
    keyStatus: "invalid",
  },
  {
    name: "a request without a model",
    model: undefined,
    status: 400,
    error: { message: "A model is required", type: "invalid_request_error" },
    keyStatus: "valid",
  },
])(
  "answers $name of the provider runtime with $status",
  async ({ model, status, error, keyStatus }) => {
    const openRouter = await startOpenRouter();
    openRouter.reject();
    const db = backend.serviceClient;
    const response = await callGateway({
      model,
      logic: new AiProviderGatewayLogic({
        storage: { openRouterCredentials: createCredentials(db) },
        services: {
          openRouter: createChat(db, openRouter.service) as never,
        },
      }),
    });
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ error });
    expect(await readKeyStatus()).toEqual([keyStatus]);
  },
);

async function callGateway({
  model,
  logic,
}: {
  model: string | undefined;
  logic: AiProviderGatewayLogic;
}) {
  const request = new Request(
    `${backend.stack.functionsUrl}/ai-provider-gateway/chat/completions`,
    {
      method: "POST",
      headers: {
        [AI_PROVIDER_GATEWAY_HEADERS.billingScope]: "user_action",
        [AI_PROVIDER_GATEWAY_HEADERS.userId]: user.id,
        [AI_PROVIDER_GATEWAY_HEADERS.aiMode]: "custom",
        [AI_PROVIDER_GATEWAY_HEADERS.fundingSource]: "byok",
      },
      body: JSON.stringify({
        model,
        messages: [{ role: "user", content: "Reply with the word: ok" }],
      }),
    },
  );
  const deps = {
    userId: null,
    request,
    aiProviderGatewayWorkflow: logic,
  } as unknown as FunctionHandlerDeps;
  const { call } = createCaller({
    backend,
    userId: null,
    buildDeps: () => deps,
  });
  return (await call(
    aiProviderGateway,
    undefined,
    aiProviderGatewayOptions,
  )) as Response;
}
