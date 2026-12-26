import { Effect } from "effect";
import { Pool } from "pg";
import { expect, it, onTestFinished, vi } from "vitest";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { bindSearchWorkflow } from "../../core/live/bind-search-workflow";
import { createTestBackend } from "../../core/tests/api";
import { createTestBackendServices } from "../../core/tests/test-services";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { SearchStorage } from "../storage/search-storage";
import { createDirectSearchQueries } from "../utils/pg-direct";
import { StreamSearchLogic } from "./stream-search-logic";

async function setup() {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const user = await backend.createUser();
  const pageId = crypto.randomUUID();
  await backend.db.query(
    `insert into public.content_entities (id, type, user_id, metadata)
     values ($1, 'web', $2, $3::jsonb)`,
    [pageId, user.id, JSON.stringify({ title: "Attention Is All You Need" })],
  );
  await backend.db.query(
    `insert into public.user_content_entities (user_id, content_id)
     values ($1, $2) on conflict do nothing`,
    [user.id, pageId],
  );

  // One connection: a held client keeps the next read in the queue.
  const pool = new Pool({
    connectionString: backend.stack.databaseUrl,
    max: 1,
  });
  onTestFinished(() => pool.end());
  const reported: unknown[] = [];
  const captured: unknown[] = [];
  const services = {
    ...createTestBackendServices({ db: backend.serviceClient }),
    backendSentry: {
      captureException: (error: unknown) => captured.push(error),
    },
  } as unknown as FunctionHandlerDeps["services"];
  const storage = {
    search: new SearchStorage({
      db: backend.serviceClient,
      directQueries: createDirectSearchQueries(
        (error) => reported.push(error),
        () => Effect.succeed(pool),
      ),
    }),
  } as unknown as FunctionHandlerDeps["storage"];
  const browse = (signal?: AbortSignal) => {
    const deps = {
      userId: user.id,
      authClaims: { sub: user.id, role: "authenticated" },
      request: new Request(backend.stack.baseUrl, { signal }),
      getApiUrl: () => backend.stack.baseUrl,
      services,
      storage,
      searchRuntimeWorkflow: { resolveLandingDemoOwnerUserId: () => null },
      searchWorkflow: bindSearchWorkflow({
        services,
        storage,
        searchWorkflow: {
          functionRegion: null,
          searchSessionStore: { startInvalidation: () => undefined },
        } as unknown as FunctionHandlerDeps["searchWorkflow"],
      }),
    } as unknown as FunctionHandlerDeps;
    return runBoundaryEffect(
      new StreamSearchLogic(deps).execute(
        { query: "", limit: 10, streamLibraryBrowse: true },
        deps,
      ),
    );
  };
  /** The last statement that PostgreSQL received on a connection. */
  const lastStatement = async (processId: number) => {
    const { rows } = await backend.db.query<{ query: string }>(
      "select query from pg_stat_activity where pid = $1",
      [processId],
    );
    return rows[0]?.query;
  };
  return { pageId, pool, reported, captured, browse, lastStatement };
}

async function readEvents(response: Response) {
  const text = await response.text();
  return text
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

it("streams a saved page with its details", async () => {
  const world = await setup();

  const events = await readEvents(await world.browse());

  expect(events[0]).toMatchObject({
    type: "results",
    results: [{ id: world.pageId }],
  });
  expect(
    events
      .slice(1, -1)
      .map(({ type }) => type)
      .sort(),
  ).toEqual(["browse_note_presence", "browse_references", "browse_tags"]);
  expect(events.at(-1)).toMatchObject({ type: "complete" });
  expect(world.captured).toEqual([]);
});

it.each(["request", "stream"] as const)(
  "starts no SQL for a queued read after the %s ends",
  async (owner) => {
    const world = await setup();
    const held = await world.pool.connect();
    const { rows } = await held.query<{ pid: number }>(
      "select pg_backend_pid() as pid",
    );
    const controller = new AbortController();
    const response = await world.browse(controller.signal);
    await vi.waitFor(() => expect(world.pool.waitingCount).toBe(1));

    if (owner === "request") controller.abort();
    else await response.body?.cancel();
    held.release();

    await vi.waitFor(() => {
      expect(world.pool.waitingCount).toBe(0);
      expect(world.pool.idleCount).toBe(1);
    });
    expect(await world.lastStatement(rows[0].pid)).toBe(
      "select pg_backend_pid() as pid",
    );
    expect(world.captured).toEqual([]);
    expect(world.reported).toEqual([]);

    const events = await readEvents(await world.browse());
    expect(events.at(-1)).toMatchObject({ type: "complete" });
  },
);

it("reports no failed details when the reader leaves after the results", async () => {
  const world = await setup();
  const response = await world.browse();
  const reader = response.body!.getReader();
  const first = await reader.read();
  expect(new TextDecoder().decode(first.value)).toContain(world.pageId);
  await reader.cancel();

  await vi.waitFor(() => {
    expect(world.pool.waitingCount).toBe(0);
    expect(world.pool.idleCount).toBe(1);
  });
  expect(world.captured).toEqual([]);
  expect(world.reported).toEqual([]);
});
