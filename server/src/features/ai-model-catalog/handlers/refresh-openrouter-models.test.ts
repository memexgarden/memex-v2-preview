import { afterAll, beforeAll, expect, it } from "vitest";
import { createTestBackend, type TestBackend } from "../../core/tests/api";

let backend: TestBackend;

beforeAll(async () => {
  backend = await createTestBackend();
  // Without a stored list, the function would ask the live website for it.
  await backend.db.query(
    `insert into public.ai_model_capability_catalogs (source, catalog, refreshed_at)
     values ('ai_iq', '{}', now()) on conflict do nothing`,
  );
});

afterAll(async () => {
  await backend?.db.query(
    "delete from public.ai_model_capability_catalogs where catalog = '{}'",
  );
  await backend?.close();
});

// Runs the built function, which contains only the storages its types name.
it("answers a request to fill the model lists that are already there", async () => {
  const user = await backend.createUser();
  const response = await backend.callFunction("refresh-openrouter-models", {
    as: user,
    body: { onlyIfMissing: true },
  });
  expect(response.status).toBe(200);
  expect(response.body).toEqual({ refreshed: false });
});
