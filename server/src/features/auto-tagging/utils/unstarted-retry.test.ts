/**
 * Backfill items whose workers did not start. The storage, the queue and its
 * lock are real, on an isolated database. Only the call to the workers is not.
 */
import { randomUUID } from "node:crypto";
import { Effect } from "effect";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { attempt } from "../../core/utils/attempt";
import { PostgresWorkOwnershipService } from "../../core/services/postgres-work-ownership-service";
import { openIsolatedDatabase } from "../../core/tests/isolated-database";
import { AutoTaggingBackfillQueueLogic } from "../logic/auto-tagging-backfill-queue-logic";
import { AutoTaggingStorage } from "../storage/auto-tagging-storage";
import { enqueueAutoTaggingBackfillForContentEntities } from "./backfill";
import { retryConnectionFailedAutoTagging } from "./connection-retry";
import { retryUnstartedBackfillItems } from "./unstarted-retry";

let database: Awaited<ReturnType<typeof openIsolatedDatabase>>;

beforeAll(async () => {
  database = await openIsolatedDatabase();
}, 60_000);

afterAll(() => database?.close());

const BACKFILL_ROW = "source = 'auto-tagging-backfill'";
const NOT_STARTED = {
  status: "failed",
  attempts: 0,
  error: "Workers are away",
};
const QUEUED = { status: "queued", attempts: 0, error: null };

async function createUser() {
  const { query } = database;
  const userId = await database.createUser();
  await query(
    `insert into public.ai_runtime_connections
       (user_id, provider, auth_mode, credential_ciphertext, credential_iv, status,
        capabilities, validated_at)
     values ($1, 'codex', 'subscription', '', '', 'connected',
        '{"provider": "codex"}', now())`,
    [userId],
  );

  const addPage = async (title: string) => {
    const [page] = await query<{ id: string }>(
      `insert into public.content_entities (type, external_id, lifecycle_status, metadata)
       values ('web', $1, 'enrichment-done', jsonb_build_object('title', $2::text)) returning id`,
      [`https://en.wikipedia.org/wiki/${title}?copy=${userId}`, title],
    );
    await query(
      "insert into public.user_content_entities (user_id, content_id, content_type) values ($1, $2, 'web')",
      [userId, page.id],
    );
    return page.id;
  };
  const addRule = async (name: string) => {
    const tagId = randomUUID();
    await query(
      "insert into public.user_tags (id, user_id, type, name) values ($1, $2, 'tag', $3)",
      [tagId, userId, name],
    );
    const [rule] = await query<{ id: string }>(
      `insert into public.user_auto_tagging_rules (user_id, tag_id, add_tag_ids, ai_prompt, enabled)
       values ($1, $2::uuid, array[$2::uuid], $3, true) returning id`,
      [userId, tagId, `Pages about ${name}`],
    );
    return rule.id;
  };

  const started: string[] = [];
  const createDeps = (acceptsRule: (ruleId: string) => boolean) => {
    const storage = {
      autoTagging: new AutoTaggingStorage({ db: database.db }),
    };
    const services = {
      workOwnership,
      autoTaggingBackfillRunner: {
        trigger: ({ batchId }: { batchId: string }) =>
          attempt(async () => {
            const [{ rule }] = await query<{ rule: string }>(
              `select original_payload->>'rule_id' as rule
               from public.content_processing_requests
              where original_payload->>'batch_id' = $1`,
              [batchId],
            );
            if (!acceptsRule(rule)) throw new Error("Workers are away");
            started.push(rule);
          }),
      },
      backendSentry: { captureException: vi.fn() },
    };
    const deps = {
      storage,
      services,
      autoTaggingWorkflow: {
        createBackfillQueueLogic: (queueDeps: FunctionHandlerDeps) =>
          Effect.succeed(new AutoTaggingBackfillQueueLogic(queueDeps)),
      },
    };
    return deps as unknown as FunctionHandlerDeps;
  };
  // Requests of one process, which all take their turn with this service.
  const workOwnership = new PostgresWorkOwnershipService({
    createClient: async () => ({
      connect: async () => undefined,
      query: async (sql, values = []) => ({ rows: await query(sql, values) }),
      end: async () => undefined,
      on: () => undefined,
    }),
    onError: (error) => {
      throw error;
    },
  });

  return {
    userId,
    started,
    addPage,
    addRule,
    /** Queues the pages for each rule. The workers take only some rules. */
    startBackfill: (pageIds: string[], accepted: string[] = []) =>
      Effect.runPromise(
        enqueueAutoTaggingBackfillForContentEntities({
          deps: createDeps((ruleId) => accepted.includes(ruleId)),
          userId,
          contentEntityIds: pageIds,
        }),
      ),
    retry: ({ workersAway = false } = {}) =>
      Effect.runPromise(
        retryConnectionFailedAutoTagging(
          { userId },
          createDeps(() => !workersAway),
        ),
      ),
    /** A retry that has read its items, but not yet queued them. */
    readRetry: async () => {
      const deps = createDeps(() => true);
      const items = await Effect.runPromise(
        deps.storage.autoTagging.listUnstartedBackfillItems({ userId }),
      );
      return () =>
        Effect.runPromise(retryUnstartedBackfillItems({ deps, userId, items }));
    },
    readRows: () =>
      query(
        `select content_entity_id as page, original_payload->>'rule_id' as rule,
                overall_status as status, auto_tagging_attempts as attempts,
                auto_tagging_error as error
           from public.content_processing_requests
          where user_id = $1 and ${BACKFILL_ROW}
          order by created_at`,
        [userId],
      ),
    /** What a worker stores for an item. Paid, and without a matching tag. */
    finish: (ruleId: string) =>
      query(
        `update public.content_processing_requests
            set overall_status = 'completed', auto_tagging_status = 'completed',
                auto_tagging_attempts = 1, auto_tagging_started_at = now(),
                auto_tagging_finished_at = now()
          where user_id = $1 and original_payload->>'rule_id' = $2`,
        [userId, ruleId],
      ),
  };
}

/** The table stores its own time for each change, which the test must set. */
async function withoutTriggers(work: () => Promise<unknown>) {
  const table = "alter table public.content_processing_requests";
  await database.query(`${table} disable trigger user`, []);
  await work();
  await database.query(`${table} enable trigger user`, []);
}

it("queues an item again after its workers did not start", async () => {
  const user = await createUser();
  const page = await user.addPage("Sourdough");
  const rule = await user.addRule("Bread");
  await user.startBackfill([page]);
  expect(await user.readRows()).toEqual([{ page, rule, ...NOT_STARTED }]);

  expect(await user.retry()).toMatchObject({ queuedCount: 1 });

  expect(await user.readRows()).toEqual([
    { page, rule, ...NOT_STARTED },
    { page, rule, ...QUEUED },
  ]);
  expect(user.started).toEqual([rule]);
  expect(await user.retry()).toMatchObject({ queuedCount: 0 });
  expect(await user.readRows()).toHaveLength(2);
});

it("queues only the rule and the page of an item that did not start", async () => {
  const user = await createUser();
  const bread = await user.addPage("Sourdough");
  const cake = await user.addPage("Sponge_cake");
  const finishedRule = await user.addRule("Finished");
  const awayRule = await user.addRule("Away");
  await user.startBackfill([bread], [finishedRule]);
  await user.finish(finishedRule);
  // This rule has an item that did not start, but only for the other page.
  await database.query(
    "update public.user_auto_tagging_rules set enabled = false where user_id = $1",
    [user.userId],
  );
  const otherRule = await user.addRule("Other page");
  await user.startBackfill([cake]);
  await database.query(
    "update public.user_auto_tagging_rules set enabled = true where user_id = $1",
    [user.userId],
  );
  const before = await user.readRows();
  user.started.length = 0;

  expect(await user.retry()).toMatchObject({ queuedCount: 2 });

  const rows = await user.readRows();
  expect(rows).toHaveLength(before.length + 2);
  expect(rows).toEqual(
    expect.arrayContaining([
      ...before,
      { page: bread, rule: awayRule, ...QUEUED },
      { page: cake, rule: otherRule, ...QUEUED },
    ]),
  );
  expect(user.started.toSorted()).toEqual([awayRule, otherRule].toSorted());
});

it("queues an item once when two retries run at the same time", async () => {
  const user = await createUser();
  const page = await user.addPage("Sourdough");
  const rule = await user.addRule("Bread");
  await user.startBackfill([page]);

  const results = await Promise.all([user.retry(), user.retry()]);

  expect(results.map(({ queuedCount }) => queuedCount).toSorted()).toEqual([
    0, 1,
  ]);
  expect(await user.readRows()).toEqual([
    { page, rule, ...NOT_STARTED },
    { page, rule, ...QUEUED },
  ]);
  expect(user.started).toEqual([rule]);
});

it("leaves an item that another retry queued and could not start", async () => {
  const user = await createUser();
  const page = await user.addPage("Sourdough");
  const rule = await user.addRule("Bread");
  await user.startBackfill([page]);
  const continueRetry = await user.readRetry();

  // The workers did not take the item, so the retry does not count it.
  expect(await user.retry({ workersAway: true })).toMatchObject({
    queuedCount: 0,
  });
  expect(await continueRetry()).toEqual({ queuedCount: 0 });

  expect(await user.readRows()).toEqual([
    { page, rule, ...NOT_STARTED },
    { page, rule, ...NOT_STARTED },
  ]);
  expect(user.started).toEqual([]);
  expect(await user.retry()).toMatchObject({ queuedCount: 1 });
});

it("tries each page once when the workers are still away", async () => {
  const user = await createUser();
  const page = await user.addPage("Sourdough");
  const rule = await user.addRule("Bread");
  // The save of this page found no usable account, so every rule runs again.
  await withoutTriggers(() =>
    database.query(
      `insert into public.content_processing_requests
         (source, user_id, content_entity_id, content_type, original_payload, overall_status,
          auto_tagging_status, auto_tagging_error, auto_tagging_attempts,
          auto_tagging_started_at, auto_tagging_finished_at, created_at, updated_at)
       select 'save', $1, $2, 'web', '{}', 'failed', 'failed',
          'Connect an AI provider subscription before using auto-tagging.', 1, t, t, t, t
         from (select now() - interval '1 hour' as t) as times`,
      [user.userId, page],
    ),
  );

  expect(await user.retry({ workersAway: true })).toMatchObject({
    retryContentEntityIds: [page],
  });

  expect(await user.readRows()).toEqual([{ page, rule, ...NOT_STARTED }]);
});

it("leaves an attempted item that a new start took over", async () => {
  const user = await createUser();
  const page = await user.addPage("Sourdough");
  const rule = await user.addRule("Bread");
  await user.startBackfill([page], [rule]);
  // A worker ran the item, and its process ended a week ago.
  await withoutTriggers(() =>
    database.query(
      `update public.content_processing_requests
          set overall_status = 'running', auto_tagging_status = 'running',
              auto_tagging_attempts = 1,
              created_at = now() - interval '7 days',
              auto_tagging_started_at = now() - interval '7 days',
              updated_at = now() - interval '7 days'
        where user_id = $1`,
      [user.userId],
    ),
  );
  await user.startBackfill([page]);
  const before = [{ page, rule, ...NOT_STARTED }];
  expect(await user.readRows()).toEqual(before);

  expect(await user.retry()).toMatchObject({ queuedCount: 0 });

  expect(await user.readRows()).toEqual(before);
});

it.each([
  {
    name: "a newer item of the same rule failed after a worker took it",
    source: "auto-tagging-backfill",
    status: "failed",
    started: true,
  },
  {
    name: "a later save tagged the page",
    source: "save",
    status: "completed",
    started: true,
  },
  {
    name: "a save will still tag the page",
    source: "save",
    status: "pending",
    started: false,
  },
])("does not queue an item when $name", async ({ source, status, started }) => {
  const user = await createUser();
  const page = await user.addPage("Sourdough");
  const rule = await user.addRule("Bread");
  await user.startBackfill([page]);
  await database.query(
    `insert into public.content_processing_requests
       (source, user_id, content_entity_id, content_type, original_payload, overall_status,
        auto_tagging_status, auto_tagging_attempts, auto_tagging_started_at, auto_tagging_finished_at)
     values ($1, $2, $3, 'web',
        case when $1 = 'save' then '{}'::jsonb else jsonb_build_object('rule_id', $4::text) end,
        case when $5 = 'pending' then 'running' else $5 end, $5, $6::int,
        case when $6::int = 1 then now() end, case when $6::int = 1 then now() end)`,
    [source, user.userId, page, rule, status, Number(started)],
  );
  const before = await user.readRows();

  expect(await user.retry()).toMatchObject({ queuedCount: 0 });

  expect(await user.readRows()).toEqual(before);
  expect(user.started).toEqual([]);
});

it("queues an item of a page whose save was tagged before the backfill", async () => {
  const user = await createUser();
  const page = await user.addPage("Sourdough");
  await user.addRule("Bread");
  await database.query(
    `insert into public.content_processing_requests
       (source, user_id, content_entity_id, content_type, original_payload, overall_status,
        auto_tagging_status, auto_tagging_attempts, auto_tagging_started_at, auto_tagging_finished_at)
     values ('save', $1, $2, 'web', '{}', 'completed', 'completed', 1,
        now() - interval '1 hour', now() - interval '1 hour')`,
    [user.userId, page],
  );
  await user.startBackfill([page]);

  expect(await user.retry()).toMatchObject({ queuedCount: 1 });
});
