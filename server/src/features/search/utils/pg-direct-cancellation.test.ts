import { expect, it, onTestFinished, vi } from "vitest";
import { RequestCancelledError } from "../../core/utils/boundary-effect";
import { getDirectPgPool } from "../../core/utils/direct-pg-pool";
import { createTestBackend } from "../../core/tests/api";
import { createDirectSearchQueries } from "./pg-direct";

it("ends a queued search read on abort and leaves the pool usable", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const user = await backend.createUser();
  const name = `queued-read-${crypto.randomUUID()}`;
  const { rows: created } = await backend.db.query<{ id: string }>(
    "insert into public.user_tags (user_id, name) values ($1, $2) returning id",
    [user.id, name],
  );

  vi.stubEnv("MEMEX_DIRECT_DATABASE_URL", backend.stack.databaseUrl);
  vi.stubEnv("SEARCH_PG_POOL_MAX", "1");
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  const reported: unknown[] = [];
  const queries = createDirectSearchQueries((error) => reported.push(error));
  const readTags = (signal?: AbortSignal) =>
    queries.callGetTagIdsByNameDirect(
      { userId: user.id, tagNames: [name] },
      {
        role: "authenticated",
        claims: { sub: user.id, role: "authenticated" },
      },
      signal,
    );

  // The only connection stays busy, so the next read must wait for it.
  const pool = await getDirectPgPool((error) => reported.push(error));
  const held = await pool.connect();
  const controller = new AbortController();
  const queued = readTags(controller.signal);
  controller.abort();
  try {
    await expect(queued).rejects.toBeInstanceOf(RequestCancelledError);
  } finally {
    held.release();
  }

  expect(await readTags()).toEqual([{ id: created[0].id, name }]);
  expect(reported).toEqual([]);
});
