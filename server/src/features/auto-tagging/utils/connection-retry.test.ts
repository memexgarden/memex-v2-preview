import { randomUUID } from "node:crypto";
import { App } from "@supabase/lite";
import { createClient } from "@supabase/supabase-js";
import { Effect } from "effect";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import {
  createDatabaseTemplate,
  openTestDatabase,
} from "../../../../../testing/e2e/pglite/database";
import type { BackendDatabase } from "../../core/database/database";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { AutoTaggingStorage } from "../storage/auto-tagging-storage";
import { retryConnectionFailedAutoTagging } from "./connection-retry";

const ORIGIN = "http://127.0.0.1:54321";
const SECRET_KEY = `sb_secret_${randomUUID().replaceAll("-", "")}`;

let connection: Awaited<ReturnType<typeof openTestDatabase>>;
let storage: AutoTaggingStorage;

beforeAll(async () => {
  connection = await openTestDatabase(await createDatabaseTemplate());
  const app = new App({
    connection,
    auth: {
      enabled: true,
      jwt_secret: randomUUID() + randomUUID(),
      publishable_key: "sb_publishable_memex_pglite",
      secret_key: SECRET_KEY,
      site_url: ORIGIN,
      email: { enable_confirmations: false },
    },
    options: { server: { disableFallback: true } },
  });
  await app.init();
  // The database has one connection, so two requests must not run at one time.
  let last: Promise<unknown> = Promise.resolve();
  storage = new AutoTaggingStorage({
    db: createClient<BackendDatabase>(ORIGIN, SECRET_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: (input, init) => {
          const answer = last.then(async () =>
            app.fetch(new Request(input, init)),
          );
          last = answer.catch(() => undefined);
          return answer;
        },
      },
    }),
  });
}, 60_000);

afterAll(() => connection?.close());

async function query<Row>(sql: string, values: unknown[]): Promise<Row[]> {
  return (await connection.driver.query<Row>(sql, values)).rows;
}

/** A user with one rule, whose page was not tagged before they connected. */
async function createUserWithFailedPage() {
  const userId = randomUUID();
  const email = `${userId}@example.com`;
  await query(
    'insert into memex_auth."user" (id, name, email, "emailVerified") values ($1, $2, $2, true)',
    [userId, email],
  );
  await query(
    "insert into public.user_profiles (id, email) values ($1, $2) on conflict (id) do nothing",
    [userId, email],
  );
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

async function retry(userId: string, trigger: () => Promise<void>) {
  const result = await Effect.runPromise(
    retryConnectionFailedAutoTagging({ userId }, {
      storage: { autoTagging: storage },
      services: {
        autoTaggingBackfillRunner: { trigger },
        backendSentry: { captureException: vi.fn() },
      },
    } as unknown as FunctionHandlerDeps),
  );
  const rows = await query(
    `select overall_status, auto_tagging_status, auto_tagging_error
       from public.content_processing_requests
      where user_id = $1 and source = 'auto-tagging-backfill'`,
    [userId],
  );
  return { result, rows };
}

it("counts the items that the workers took as queued", async () => {
  const userId = await createUserWithFailedPage();
  const { result, rows } = await retry(userId, async () => undefined);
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
    Promise.reject(new Error("Workers are away")),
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
