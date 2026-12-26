import { lockTestCatalog } from "../utils/test-catalog-lock";
import { randomUUID } from "node:crypto";
import { Effect } from "effect";
import { expect, it, onTestFinished } from "vitest";
import type { AiIqCatalog } from "@app/common/features/ai-runtime/types";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend } from "../../core/tests/api";
import { createStopPoint, describeRequest } from "../../core/tests/stop-point";
import { createTestBackendServices } from "../../core/tests/test-services";
import { AIModelCatalogLogic } from "./ai-model-catalog-logic";

// Older than each real row, so that the refresh retires only the row of the test.
const EARLIER = "1999-01-01T00:00:00.000Z";
const REFRESHED_AT = "2000-01-01T00:00:00.000Z";

it.each([
  ["the model classes", "/ai_model_capability_catalogs"],
  ["the new models", "/openrouter_models"],
])("stores the whole catalog when it stops after %s", async (_name, table) => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  await lockTestCatalog(backend);
  pointBackendCodeAtNamespace(backend);
  const oldId = `test/old-${randomUUID()}`;
  const newId = `test/new-${randomUUID()}`;
  const classes = await backend.db.query<{
    catalog: AiIqCatalog;
    refreshed_at: Date;
  }>("select catalog, refreshed_at from public.ai_model_capability_catalogs");
  const catalog = classes.rows[0]?.catalog ?? {
    apiVersion: "1",
    methodologyVersion: "1",
    updatedAt: EARLIER,
    models: [],
  };
  await backend.db.query(
    `insert into public.openrouter_models (id, provider, name, refreshed_at)
       values ($1, 'test', 'Old model', $2)`,
    [oldId, EARLIER],
  );
  onTestFinished(async () => {
    await backend.db.query(
      "delete from public.openrouter_models where id = any($1)",
      [[oldId, newId]],
    );
    await backend.db.query("delete from public.ai_model_capability_catalogs");
    for (const row of classes.rows) {
      await backend.db.query(
        `insert into public.ai_model_capability_catalogs (source, catalog, refreshed_at)
           values ('ai_iq', $1, $2)`,
        [row.catalog, row.refreshed_at],
      );
    }
  });

  const stopPoint = createStopPoint();
  const services = createTestBackendServices();
  services.openRouter.hasApiKey = () => true;
  services.openRouter.listModelCatalogEntries = async () => [
    {
      id: newId,
      provider: "test",
      name: "New model",
      inputPricePerMillion: 1,
      outputPricePerMillion: 1,
      rawMetadata: {},
    },
  ];
  const { storage } = setupDatabaseDeps({
    services,
    fetch: async (input, init) => {
      const response = await fetch(input, init);
      await stopPoint.reach(describeRequest(input, init));
      return response;
    },
  });
  const logic = new AIModelCatalogLogic({
    services: {
      openRouter: services.openRouter,
      aiIq: { listModels: async () => catalog },
      modelCatalogWorker: { refresh: () => Effect.void },
    },
    storage,
  });

  await stopPoint.runUntil(
    logic.refreshCatalogs({ userId: randomUUID(), refreshedAt: REFRESHED_AT }),
    (point) => point.includes(table),
  );

  const { rows } = await backend.db.query(
    `select id, is_available from public.openrouter_models
      where id = any($1) order by name`,
    [[oldId, newId]],
  );
  expect(rows).toEqual([
    { id: newId, is_available: true },
    { id: oldId, is_available: false },
  ]);
});
