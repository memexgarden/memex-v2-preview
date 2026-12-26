import { lockTestCatalog } from "../utils/test-catalog-lock";
import { expect, it, onTestFinished } from "vitest";
import { createTestBackend } from "../../core/tests/api";

// Runs the built function, which contains only the storages its types name.
it("answers a request to fill the model lists that are already there", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  await lockTestCatalog(backend);
  // Without a stored list, the function would ask the live website for it.
  const seeded = await backend.db.query(
    `insert into public.ai_model_capability_catalogs (source, catalog, refreshed_at)
     values ('ai_iq', '{}', now()) on conflict do nothing`,
  );
  if (seeded.rowCount) {
    onTestFinished(async () => {
      await backend.db.query(
        "delete from public.ai_model_capability_catalogs where source = 'ai_iq' and catalog = '{}'",
      );
    });
  }
  const user = await backend.createUser();
  const response = await backend.callFunction("refresh-openrouter-models", {
    as: user,
    body: { onlyIfMissing: true },
  });
  expect(response.status).toBe(200);
  expect(response.body).toEqual({ refreshed: false });
});
