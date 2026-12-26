/**
 * The start of a queued backfill. Storage and the database are real. Only the
 * call to the workers is not.
 */
import { randomUUID } from "node:crypto";
import { Effect, Fiber } from "effect";
import { afterAll, beforeAll, expect, it } from "vitest";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend, type TestBackend } from "../../core/tests/api";
import { createTestBackendServices } from "../../core/tests/test-services";
import { pointBackendCodeAtNamespace } from "../testing/test-ai-prompt-rules";
import { startAutoTaggingBackfill } from "./backfill-start";

let backend: TestBackend;

beforeAll(async () => {
  backend = await createTestBackend();
  pointBackendCodeAtNamespace(backend);
});

afterAll(() => backend?.close());

const QUEUED = { status: "queued", tagging: "pending", error: null };
const NOT_STARTED = {
  status: "failed",
  tagging: "failed",
  error: "Workers are away",
};

/** Two queued items of the backfill, and one of another backfill. */
async function setUp(trigger: () => Effect.Effect<void, unknown>) {
  const user = await backend.createUser({ initialize: false });
  const batchId = randomUUID();
  const otherBatchId = randomUUID();
  await backend.db.query(
    `insert into public.content_processing_requests
       (user_id, content_entity_id, original_payload, overall_status,
        auto_tagging_status, source)
     select $1, gen_random_uuid(), jsonb_build_object('batch_id', batch),
            'queued', 'pending', 'auto-tagging-backfill'
       from unnest($2::text[]) as batch`,
    [user.id, [batchId, batchId, otherBatchId]],
  );
  const reports: unknown[] = [];
  const services = Object.assign(createTestBackendServices(), {
    backendSentry: {
      captureException: (error: unknown) => void reports.push(error),
    },
    autoTaggingBackfillRunner: { trigger },
  });
  const work = startAutoTaggingBackfill({
    deps: { storage: setupDatabaseDeps({ services }).storage, services },
    batchId,
  });
  const readRows = async (batch: string) => {
    const { rows } = await backend.db.query(
      `select overall_status as status, auto_tagging_status as tagging,
              auto_tagging_error as error
         from public.content_processing_requests
        where user_id = $1 and original_payload->>'batch_id' = $2`,
      [user.id, batch],
    );
    return rows;
  };
  return {
    work,
    reports,
    readItems: () => readRows(batchId),
    readOtherItems: () => readRows(otherBatchId),
  };
}

it("leaves the items queued when the workers take the backfill", async () => {
  const { work, readItems } = await setUp(() => Effect.void);
  expect(await Effect.runPromise(work)).toBe(true);
  expect(await readItems()).toEqual([QUEUED, QUEUED]);
});

it("fails the queued items with the reason when the workers are away", async () => {
  const { work, reports, ...items } = await setUp(() =>
    Effect.fail(new Error("Workers are away")),
  );
  expect(await Effect.runPromise(work)).toBe(false);
  expect(await items.readItems()).toEqual([NOT_STARTED, NOT_STARTED]);
  expect(await items.readOtherItems()).toEqual([QUEUED]);
  expect(reports).toEqual([new Error("Workers are away")]);
});

it("still fails the queued items when the caller leaves before the answer", async () => {
  const sent = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<void>();
  const { work, readItems } = await setUp(() =>
    Effect.tryPromise({
      try: () => {
        sent.resolve();
        return answer.promise;
      },
      catch: (error) => error,
    }),
  );
  const fiber = Effect.runFork(work);
  await sent.promise;
  expect(await readItems()).toEqual([QUEUED, QUEUED]);

  const stopped = Effect.runPromise(Fiber.interrupt(fiber));
  answer.reject(new Error("Workers are away"));
  await stopped;

  expect(await readItems()).toEqual([NOT_STARTED, NOT_STARTED]);
});
