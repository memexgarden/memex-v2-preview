import { subscribe, unsubscribe } from "node:diagnostics_channel";
import { Client } from "pg";
import { expect, it, onTestFinished, vi } from "vitest";
import migration from "../../../../functions/self-serve-user-data-migration/index";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import { createTestBackend } from "../../core/tests/api";

it("cancels only the status read when the caller leaves a running migration", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  pointBackendCodeAtNamespace(backend);
  process.env.MEMEX_ANON_KEY = backend.stack.publishableKey;
  const user = await backend.createUser();
  const { rows } = await backend.db.query(
    `insert into public.user_data_migration_runs
       (id, legacy_firebase_uid, destination_user_id, status, stage)
     values ($1, $2, $3, 'running', 'importing') returning *`,
    [crypto.randomUUID(), crypto.randomUUID(), user.id],
  );
  const status = (signal?: AbortSignal) =>
    migration(
      new Request(
        `${backend.stack.functionsUrl}/self-serve-user-data-migration`,
        {
          method: "POST",
          headers: {
            authorization: `Bearer ${user.accessToken}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({ action: "status" }),
          signal,
        },
      ),
    );

  let reads = 0;
  let transportError: unknown;
  function observe(message: unknown, channel: string | symbol) {
    const { request, error } = message as {
      request: { path: string };
      error?: unknown;
    };
    if (
      !request.path.includes("user_data_migration_runs") ||
      !request.path.includes(user.id)
    )
      return;
    if (channel === "undici:request:create") reads++;
    else transportError = error;
  }
  subscribe("undici:request:create", observe);
  subscribe("undici:request:error", observe);
  onTestFinished(() => {
    unsubscribe("undici:request:create", observe);
    unsubscribe("undici:request:error", observe);
  });

  expect((await status(AbortSignal.abort())).status).toBe(499);
  expect(reads).toBe(0);
  const response = await status();
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    status: { runId: rows[0].id, status: rows[0].status, stage: rows[0].stage },
  });
  expect(reads).toBe(1);

  const lock = new Client({ connectionString: backend.stack.databaseUrl });
  await lock.connect();
  try {
    await lock.query("begin");
    await lock.query(
      "lock table public.user_data_migration_runs in access exclusive mode",
    );
    const controller = new AbortController();
    const pending = status(controller.signal);
    await vi.waitFor(async () => {
      const blocked = await lock.query(
        `select 1 from pg_locks where relation = 'public.user_data_migration_runs'::regclass
           and mode = 'AccessShareLock' and not granted`,
      );
      expect(blocked.rowCount).toBeGreaterThan(0);
      expect(reads).toBe(2);
    });
    controller.abort();
    await vi.waitFor(() => {
      expect(transportError).toMatchObject({ name: "AbortError" });
    });
    expect((await pending).status).toBe(499);
  } finally {
    await lock.end();
  }

  const persisted = await backend.db.query(
    "select * from public.user_data_migration_runs where destination_user_id = $1",
    [user.id],
  );
  expect(persisted.rows).toEqual(rows);
});
