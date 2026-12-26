import { randomUUID } from "node:crypto";
import { Effect } from "effect";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { PostgresWorkOwnershipService } from "../../core/services/postgres-work-ownership-service";
import { openIsolatedDatabase } from "../../core/tests/isolated-database";
import { AutoTaggingBackfillQueueLogic } from "../logic/auto-tagging-backfill-queue-logic";
import { AutoTaggingStorage } from "../storage/auto-tagging-storage";
import { retryConnectionFailedAutoTagging } from "./connection-retry";

let database: Awaited<ReturnType<typeof openIsolatedDatabase>>;

beforeAll(async () => {
  database = await openIsolatedDatabase();
}, 60_000);

afterAll(() => database?.close());

/** A user with one rule, whose page was not tagged before they connected. */
async function createUserWithFailedPage() {
  const { query } = database;
  const userId = await database.createUser();
  const [page] = await query<{ id: string }>(
    `insert into public.content_entities (type, external_id, lifecycle_status, metadata)
     values ('web', $1, 'enrichment-done', '{"title":"Sourdough"}') returning id`,
    [`https://en.wikipedia.org/wiki/Sourdough?copy=${userId}`],
  );
  await query(
    "insert into public.user_content_entities (user_id, content_id, content_type) values ($1, $2, 'web')",
    [userId, page.id],
  );
  const tagId = randomUUID();
  await query(
    "insert into public.user_tags (id, user_id, type, name) values ($1, $2, 'tag', 'Bread')",
    [tagId, userId],
  );
  await query(
    `insert into public.user_auto_tagging_rules (user_id, tag_id, add_tag_ids, ai_prompt, enabled)
     values ($1, $2::uuid, array[$2::uuid], 'Pages about bread', true)`,
    [userId, tagId],
  );
  await query(
    `insert into public.content_processing_requests
       (source, user_id, content_entity_id, content_type, original_payload,
        overall_status, auto_tagging_status, auto_tagging_error, auto_tagging_finished_at)
     values ('save', $1, $2, 'web', '{}', 'failed', 'failed',
        'Connect an AI provider subscription before using auto-tagging.',
        now() - interval '1 hour')`,
    [userId, page.id],
  );
  await query(
    `insert into public.ai_runtime_connections
       (user_id, provider, auth_mode, credential_ciphertext, credential_iv, status,
        capabilities, validated_at)
     values ($1, 'codex', 'subscription', '', '', 'connected',
        '{"provider": "codex"}', now())`,
    [userId],
  );
  return userId;
}

async function retry(
  userId: string,
  trigger: () => Effect.Effect<void, unknown>,
) {
  const workOwnership = new PostgresWorkOwnershipService({
    createClient: async () => ({
      connect: async () => undefined,
      query: async (sql, values = []) => ({
        rows: await database.query(sql, values),
      }),
      end: async () => undefined,
      on: () => undefined,
    }),
    onError: (error) => {
      throw error;
    },
  });
  const result = await Effect.runPromise(
    retryConnectionFailedAutoTagging({ userId }, {
      storage: { autoTagging: new AutoTaggingStorage({ db: database.db }) },
      services: {
        workOwnership,
        autoTaggingBackfillRunner: { trigger },
        backendSentry: { captureException: vi.fn() },
      },
      autoTaggingWorkflow: {
        createBackfillQueueLogic: (deps: FunctionHandlerDeps) =>
          Effect.succeed(new AutoTaggingBackfillQueueLogic(deps)),
      },
    } as unknown as FunctionHandlerDeps),
  );
  const rows = await database.query(
    `select overall_status, auto_tagging_status, auto_tagging_error
       from public.content_processing_requests
      where user_id = $1 and source = 'auto-tagging-backfill'`,
    [userId],
  );
  return { result, rows };
}

it("counts the items that the workers took as queued", async () => {
  const userId = await createUserWithFailedPage();
  const { result, rows } = await retry(userId, () => Effect.void);
  expect(result).toMatchObject({
    eligibleCount: 1,
    queuedCount: 1,
    updatedCount: 0,
  });
  expect(rows).toEqual([
    {
      overall_status: "queued",
      auto_tagging_status: "pending",
      auto_tagging_error: null,
    },
  ]);
});

it("closes the items that the workers did not take and does not count them", async () => {
  const userId = await createUserWithFailedPage();
  const { result, rows } = await retry(userId, () =>
    Effect.fail(new Error("Workers are away")),
  );
  expect(rows).toEqual([
    {
      overall_status: "failed",
      auto_tagging_status: "failed",
      auto_tagging_error: "Workers are away",
    },
  ]);
  expect(result).toMatchObject({
    eligibleCount: 1,
    queuedCount: 0,
    updatedCount: 0,
  });
});
