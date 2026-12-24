import { afterAll, beforeAll, expect, it } from "vitest";
import { createTestBackend, type TestBackend } from "../../core/tests/api";

let backend: TestBackend;

beforeAll(async () => {
  backend = await createTestBackend();
});

afterAll(async () => {
  await backend?.close();
});

// Runs the built function, which contains only the storages its types name.
it("answers a refresh from a user without an OpenRouter key", async () => {
  const user = await backend.createUser();
  const response = await backend.callFunction("refresh-openrouter-models", {
    as: user,
    body: { onlyIfMissing: false },
  });
  expect(response.status).toBe(200);
  expect(response.body).toEqual({ refreshed: false });
});
