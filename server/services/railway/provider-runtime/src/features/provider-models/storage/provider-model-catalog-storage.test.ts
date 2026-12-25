import { afterAll, beforeAll, expect, it } from "vitest";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import { openIsolatedDatabase } from "../../provider-state/utils/test-isolated-database";
import { ProviderModelCatalogStorage } from "./provider-model-catalog-storage";

let database: Awaited<ReturnType<typeof openIsolatedDatabase>>;

beforeAll(async () => {
  database = await openIsolatedDatabase();
}, 60_000);
afterAll(() => database?.close());

it("reads every page of the shared prices", async () => {
  await database.query(
    "insert into public.openrouter_models (id, provider, name) select 'model-' || number, 'test', 'Test' from generate_series(1, 1001) number",
    [],
  );
  const storage = new ProviderModelCatalogStorage({ db: database.db });
  const rows = await runRuntimeEffect(
    storage.listPriceRows(new AbortController().signal),
  );
  expect(new Set(rows.map((row) => row.id)).size).toBe(1001);
  expect(rows).toHaveLength(1001);
}, 20_000);
