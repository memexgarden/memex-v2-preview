import { expect, it, onTestFinished } from "vitest";
import type { OpenRouterModelCatalogEntry } from "@app/common/features/ai-chat/types";
import type { AiIqCatalog } from "@app/common/features/ai-runtime/types";
import { createTestBackend } from "../../core/tests/api";
import { createCaller } from "../../core/tests/leaving-caller";
import { RequestCancelledError } from "../../core/utils/boundary-effect";
import { AIModelCatalogStorage } from "../storage/ai-model-catalog-storage";
import { AIModelCatalogLogic } from "./ai-model-catalog-logic";

type Deps = ConstructorParameters<typeof AIModelCatalogLogic>[0];

// Older than each stored model, so the refresh marks no other model as stale.
const REFRESHED_AT = "2001-01-01T00:00:00.000Z";

/** The real Logic, Storage and database. The test answers the two sources. */
async function createCatalog() {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const { db } = backend;
  const modelId = `test/${crypto.randomUUID()}`;
  const readAiIqRow = async () => {
    const { rows } = await db.query<{ catalog: object; refreshed_at: Date }>(
      `select catalog, refreshed_at from public.ai_model_capability_catalogs
       where source = 'ai_iq'`,
    );
    return rows.at(0);
  };
  const before = await readAiIqRow();
  // The tests of this backend share both catalogs.
  onTestFinished(async () => {
    await db.query("delete from public.openrouter_models where id = $1", [
      modelId,
    ]);
    await db.query(
      "delete from public.ai_model_capability_catalogs where source = 'ai_iq'",
    );
    if (before) {
      await db.query(
        `insert into public.ai_model_capability_catalogs (source, catalog, refreshed_at)
         values ('ai_iq', $1::jsonb, $2)`,
        [JSON.stringify(before.catalog), before.refreshed_at],
      );
    }
  });

  const models = Promise.withResolvers<OpenRouterModelCatalogEntry[]>();
  const capabilities = Promise.withResolvers<AiIqCatalog>();
  const modelSignal = Promise.withResolvers<AbortSignal | undefined>();
  const openRouter = {
    listModelCatalogEntries: (options) => {
      modelSignal.resolve(options?.signal);
      return models.promise;
    },
  } as Deps["services"]["openRouter"];
  const caller = createCaller({
    backend,
    userId: null,
    buildDeps: (client) => ({
      storage: { aiModelCatalog: new AIModelCatalogStorage({ db: client }) },
      services: { openRouter },
    }),
  });
  const refresh = () =>
    caller.call(
      (_input: object, { storage, services }) =>
        new AIModelCatalogLogic({
          storage,
          services: {
            openRouter: services.openRouter,
            aiIq: { listModels: () => capabilities.promise },
          },
        }).refreshOpenRouterModelCatalog({ refreshedAt: REFRESHED_AT }),
      {},
      { cancelOnDisconnect: true },
    );
  const readModels = async () => {
    const { rows } = await db.query(
      "select name, refreshed_at from public.openrouter_models where id = $1",
      [modelId],
    );
    return rows;
  };
  const model: OpenRouterModelCatalogEntry = {
    id: modelId,
    provider: "test",
    name: "Test model",
    inputPricePerMillion: 1,
    outputPricePerMillion: 2,
    rawMetadata: {},
  };
  return {
    caller,
    refresh,
    model,
    models,
    capabilities,
    modelSignal: modelSignal.promise,
    before,
    readAiIqRow,
    readModels,
  };
}

it("stops the other source and stores nothing when one source fails", async () => {
  const catalog = await createCatalog();
  const result = catalog.refresh();
  const signal = await catalog.modelSignal;
  catalog.capabilities.reject(new Error("AI IQ is unavailable"));

  await expect(result).rejects.toThrow("AI IQ is unavailable");
  expect(signal?.aborted).toBe(true);
  catalog.models.resolve([catalog.model]);
  expect(await catalog.readAiIqRow()).toEqual(catalog.before);
  expect(await catalog.readModels()).toEqual([]);
});

it("stores both catalogs when the caller leaves during the first write", async () => {
  const catalog = await createCatalog();
  const capabilities: AiIqCatalog = {
    apiVersion: "1",
    methodologyVersion: "1",
    updatedAt: REFRESHED_AT,
    models: [],
  };
  catalog.models.resolve([catalog.model]);
  catalog.capabilities.resolve(capabilities);

  const left = await catalog.caller.leaveDuringFirstAnswer(catalog.refresh);
  left.release();

  expect(await left.outcome).toBeInstanceOf(RequestCancelledError);
  const refreshed_at = new Date(REFRESHED_AT);
  expect(await catalog.readAiIqRow()).toEqual({
    catalog: capabilities,
    refreshed_at,
  });
  expect(await catalog.readModels()).toEqual([
    { name: catalog.model.name, refreshed_at },
  ]);
});
