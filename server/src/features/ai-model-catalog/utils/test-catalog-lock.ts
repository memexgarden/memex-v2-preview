import { onTestFinished } from "vitest";
import type { TestBackend } from "../../core/tests/api";

// The catalog is shared across accounts. Keep its snapshot and restoration
// together even when another catalog suite runs in the same test database.
export async function lockTestCatalog(backend: TestBackend) {
  const session = await backend.db.connect();
  onTestFinished(() => session.release(true));
  await session.query("select pg_advisory_lock(hashtext($1))", [
    "test:ai-model-catalog",
  ]);
}
