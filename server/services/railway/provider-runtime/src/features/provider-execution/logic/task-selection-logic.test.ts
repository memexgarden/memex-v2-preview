import { Effect } from "effect";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import {
  createProviderRuntimeModelSelectionValue,
  type AiRuntimeModel,
} from "@app/common/features/ai-runtime/types";
import { RuntimeEncryption } from "../../core/utils/encryption";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import capture from "../../provider-models/logic/__fixtures__/shared-catalogs-capture.json" with { type: "json" };
import { ModelCatalogRefreshLogic } from "../../provider-models/logic/model-catalog-refresh-logic";
import { ProviderModelCatalogStorage } from "../../provider-models/storage/provider-model-catalog-storage";
import { readAfterFirstFill } from "../../provider-models/utils/read-after-first-fill";
import { AiRuntimeStorage } from "../../provider-state/storage/ai-runtime-storage";
import type { CreateConnectionParams } from "../../provider-state/types";
import { openIsolatedDatabase } from "../../provider-state/utils/test-isolated-database";
import { TaskPreferenceLogic } from "./task-preference-logic";
import { TaskSelectionLogic } from "./task-selection-logic";

// Each test uses a real database, which is slow on a loaded machine.
vi.setConfig({ testTimeout: 20_000 });

const MODEL_ID = "claude-opus-5.5";
const LIST_FAILURE =
  "The model catalog could not be refreshed: The provider is down";

let database: Awaited<ReturnType<typeof openIsolatedDatabase>>;

beforeAll(async () => {
  database = await openIsolatedDatabase();
  await database.query(
    "insert into public.ai_model_capability_catalogs (source, catalog, refreshed_at) values ('ai_iq', $1, now())",
    [JSON.stringify(capture.aiIqCatalog)],
  );
}, 60_000);
afterAll(() => database?.close());
afterEach(() => {
  vi.restoreAllMocks();
});

/** A user whose accounts give their models, or fail to. */
async function setup() {
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  const userId = await database.createUser();
  const storage = new AiRuntimeStorage({
    db: database.db,
    encryption: new RuntimeEncryption("task-selection-test"),
  });
  const offered = new Map<string, AiRuntimeModel[]>();
  const providerModelCatalog = new ProviderModelCatalogStorage({
    db: database.db,
  });
  const catalog = new ModelCatalogRefreshLogic({
    storage: { aiRuntime: storage, providerModelCatalog },
    discover: ({ connectionId }) => {
      const models = offered.get(connectionId);
      return models
        ? Effect.succeed(models)
        : Effect.fail(new Error("The provider is down"));
    },
  });
  const connect = async (
    provider: CreateConnectionParams["provider"],
    modelIds?: string[],
  ) => {
    const { id: connectionId } = await runRuntimeEffect(
      storage.createConnection({
        userId,
        provider,
        authMode: "api_key",
        displayName: provider,
        credential: "test-key",
        capabilities: {} as CreateConnectionParams["capabilities"],
      }),
    );
    if (modelIds) {
      offered.set(
        connectionId,
        modelIds.map((id) => ({ id, name: id, provider, isDefault: false })),
      );
    }
    await runRuntimeEffect(
      catalog.refresh({ userId, connectionId }).pipe(Effect.ignore),
    );
    return connectionId;
  };
  const logic = new TaskSelectionLogic({
    storage,
    listConnectionModels: (params) => catalog.list(params),
    listCachedConnectionModels: (connection) => catalog.listCached(connection),
    readAfterFirstFill: (read) =>
      readAfterFirstFill({ read, isFilled: providerModelCatalog.isFilled() }),
  });
  const preferences = new TaskPreferenceLogic({ storage });
  const resolve = (params: Parameters<TaskSelectionLogic["resolve"]>[0]) =>
    runRuntimeEffect(logic.resolve(params));
  return { connect, preferences, resolve, userId };
}

it("reports a failed model list instead of a missing model", async () => {
  const { connect, resolve, userId } = await setup();
  await connect("claude", ["claude-other"]);
  await connect("claude");
  await expect(
    resolve({
      userId,
      taskKind: "chat",
      requestedModel: createProviderRuntimeModelSelectionValue(
        "claude",
        MODEL_ID,
      ),
    }),
  ).rejects.toThrow(LIST_FAILURE);
});

it("finds the model on another account when one list failed", async () => {
  const { connect, resolve, userId } = await setup();
  const connectionId = await connect("claude", [MODEL_ID]);
  await connect("claude");
  expect(
    await resolve({
      userId,
      taskKind: "chat",
      requestedModel: createProviderRuntimeModelSelectionValue(
        "claude",
        MODEL_ID,
      ),
    }),
  ).toMatchObject({ connection: { id: connectionId }, modelId: MODEL_ID });
});

it("runs a background task on the next account when one list failed", async () => {
  const { connect, preferences, resolve, userId } = await setup();
  await runRuntimeEffect(
    preferences.put({
      userId,
      taskKind: "content_summary",
      body: {
        modelId: createProviderRuntimeModelSelectionValue("grok", "grok-5"),
        betaEnabled: true,
      },
    }),
  );
  const connectionId = await connect("claude", [MODEL_ID]);
  const request = { userId, taskKind: "content_summary" } as const;
  const failing = await connect("codex");
  expect(await resolve(request)).toMatchObject({
    connection: { id: connectionId },
    modelId: MODEL_ID,
  });
  await database.query(
    "update public.ai_runtime_connections set status = 'revoked' where user_id = $1 and id <> $2",
    [userId, failing],
  );
  await expect(resolve(request)).rejects.toThrow(LIST_FAILURE);
});
