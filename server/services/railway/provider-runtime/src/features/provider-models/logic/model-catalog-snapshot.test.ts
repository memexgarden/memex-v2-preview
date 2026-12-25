import { Effect } from "effect";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import type { AiRuntimeModel } from "@app/common/features/ai-runtime/types";
import { RuntimeEncryption } from "../../core/utils/encryption";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import { AiRuntimeStorage } from "../../provider-state/storage/ai-runtime-storage";
import type { CreateConnectionParams } from "../../provider-state/types";
import { openIsolatedDatabase } from "../../provider-state/utils/test-isolated-database";
import { ProviderModelCatalogStorage } from "../storage/provider-model-catalog-storage";
import capture from "./__fixtures__/shared-catalogs-capture.json" with { type: "json" };
import { ModelCatalogRefreshLogic } from "./model-catalog-refresh-logic";

// Each test uses a real database, which is slow on a loaded machine.
vi.setConfig({ testTimeout: 20_000 });

const MODEL: AiRuntimeModel = {
  id: "claude-opus-5.5",
  name: "Claude Opus 5.5",
  provider: "claude",
  isDefault: false,
};

let database: Awaited<ReturnType<typeof openIsolatedDatabase>>;

beforeAll(async () => {
  database = await openIsolatedDatabase();
  const { openRouterModel: model, aiIqCatalog } = capture;
  await database.query(
    `insert into public.openrouter_models
      (id, provider, name, input_price_per_million, output_price_per_million, is_available,
        input_modalities, output_modalities)
      values ($1, 'anthropic', 'Test', 4, 20, true, '{text}', '{text}')`,
    [model.id],
  );
  await database.query(
    "insert into public.ai_model_capability_catalogs (source, catalog, refreshed_at) values ('ai_iq', $1, now())",
    [JSON.stringify(aiIqCatalog)],
  );
}, 60_000);
afterAll(() => database?.close());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** An account and the number of price reads. A test can hold the first read. */
async function setup() {
  const userId = await database.createUser();
  const firstRead = Promise.withResolvers<"answer" | "fail">();
  let reads = 0;
  const db = database.connect(async (request) => {
    if (new URL(request.url).pathname.endsWith("/openrouter_models")) {
      reads += 1;
      if (reads === 1 && (await firstRead.promise) === "fail")
        return Response.json({ message: "The read failed" }, { status: 400 });
    }
    return database.answer(request);
  });
  const storage = new AiRuntimeStorage({
    db,
    encryption: new RuntimeEncryption("model-catalog-snapshot-test"),
  });
  const discovery = Promise.withResolvers<AiRuntimeModel[]>();
  const logic = new ModelCatalogRefreshLogic({
    storage: {
      aiRuntime: storage,
      providerModelCatalog: new ProviderModelCatalogStorage({ db }),
    },
    discover: () => Effect.promise(() => discovery.promise),
  });
  const { id: connectionId } = await runRuntimeEffect(
    storage.createConnection({
      userId,
      provider: "claude",
      authMode: "api_key",
      displayName: "Claude",
      credential: "test-key",
      capabilities: {} as CreateConnectionParams["capabilities"],
    }),
  );
  const account = { userId, connectionId };
  return {
    discovery,
    firstRead,
    initialize: (signal?: AbortSignal) =>
      runRuntimeEffect(logic.initializeConnection(account), { signal }),
    list: (signal?: AbortSignal) =>
      runRuntimeEffect(logic.list(account), { signal }),
    logic,
    reads: () => reads,
  };
}

it("keeps today's prices when yesterday's read fails late", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  const { discovery, firstRead, initialize, list, reads } = await setup();
  discovery.resolve([MODEL]);
  await initialize();

  vi.setSystemTime("2026-12-24T23:59:00Z");
  const yesterday = list();
  await expect.poll(reads).toBe(1);
  vi.setSystemTime("2026-12-25T00:01:00Z");
  await list();
  expect(reads()).toBe(2);
  firstRead.resolve("fail");
  await yesterday;

  vi.setSystemTime("2026-12-25T00:07:00Z");
  expect(await list()).toMatchObject([{ id: MODEL.id }]);
  expect(reads()).toBe(2);
});

it("gives the prices to other callers when the first one leaves", async () => {
  const { discovery, firstRead, initialize, list, reads } = await setup();
  discovery.resolve([MODEL]);
  await initialize();

  const first = new AbortController();
  const left = expect(list(first.signal)).rejects.toThrow();
  await expect.poll(reads).toBe(1);
  const second = list();
  first.abort();
  await left;
  firstRead.resolve("answer");

  expect(await second).toMatchObject([
    { id: MODEL.id, metadata: { inputPricePerMillion: 4 } },
  ]);
  expect(reads()).toBe(1);
});

it("saves the discovered models when the caller leaves", async () => {
  const { discovery, firstRead, initialize, list, logic } = await setup();
  firstRead.resolve("answer");
  const caller = new AbortController();
  const left = expect(initialize(caller.signal)).rejects.toThrow();
  await expect.poll(() => logic.hasActiveWork()).toBe(true);
  caller.abort();
  await left;
  discovery.resolve([MODEL]);
  await runRuntimeEffect(logic.awaitDiscoveries());

  expect(logic.hasActiveWork()).toBe(false);
  expect(await list()).toMatchObject([{ id: MODEL.id }]);
});
