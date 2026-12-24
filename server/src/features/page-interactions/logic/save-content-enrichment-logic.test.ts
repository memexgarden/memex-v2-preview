/**
 * The enrichment of an accepted save when a write to its processing request
 * fails. Logic, Storage and the database are real. The only double is the call
 * to the enrich-content function, which does the paid work.
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import type { EnrichContentOutput } from "@app/common/features/cloud-functions/services/types";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend, type TestBackend } from "../../core/tests/api";
import { createTestBackendServices } from "../../core/tests/test-services";

let backend: TestBackend;

beforeAll(async () => {
  backend = await createTestBackend();
  pointBackendCodeAtNamespace(backend);
});

afterAll(() => backend.close());

type RequestWrite = Record<string, unknown>;

/** A saved web page whose request waits for its enrichment. */
async function setup(failWrite: (write: RequestWrite) => boolean) {
  const user = await backend.createUser({ initialize: false });
  const content = await backend.db.query<{ id: string }>(
    `insert into public.content_entities (type, user_id, external_id)
     values ('web', $1, $2) returning id`,
    [user.id, crypto.randomUUID()],
  );
  const contentEntityId = content.rows[0]!.id;
  const request = await backend.db.query<{ id: string }>(
    `insert into public.content_processing_requests
       (user_id, content_entity_id, original_payload, current_stage,
        overall_status, fetch_status, fetch_attempts)
     values ($1, $2, '{}', 'fetch', 'running', 'completed', 1) returning id`,
    [user.id, contentEntityId],
  );
  const processingRequestId = request.rows[0]!.id;

  const { pageInteractionsRuntimeWorkflow } = setupDatabaseDeps({
    services: {
      ...createTestBackendServices(),
      logger: new MemoryLoggerService(),
    },
    fetch: async (input, init) => {
      const sent = new Request(input, init);
      const isRequestWrite =
        sent.url.includes("/rpc/memex_update_content_processing_request") ||
        (sent.method === "PATCH" &&
          sent.url.includes("/content_processing_requests"));
      if (isRequestWrite) {
        const body = (await sent.clone().json()) as RequestWrite;
        if (failWrite((body.p_patch as RequestWrite | undefined) ?? body)) {
          return Response.json({ message: "write failed" }, { status: 500 });
        }
      }
      return fetch(sent);
    },
  });
  const enriched: EnrichContentOutput = {
    success: true,
    updated: true,
    message: "enriched",
  };
  const provider = {
    calls: 0,
    /** The answer to each call; the last one repeats. */
    answers: [async () => enriched] as (() => Promise<EnrichContentOutput>)[],
  };

  return {
    enriched,
    provider,
    processingRequestId,
    enrich: (options: { bestEffort: boolean; waitForIndexing?: boolean }) =>
      pageInteractionsRuntimeWorkflow.enrichment.invokeEnrichContentFunction({
        ...options,
        invokeEnrichment: () => {
          const answer = provider.answers[provider.calls];
          provider.calls += 1;
          return (answer ?? provider.answers.at(-1)!)();
        },
        contentEntityId,
        contentType: "web",
        reason: "insert",
        processingRequestId,
      }),
    async readRequest() {
      const { rows } = await backend.db.query(
        `select current_stage, overall_status, enrichment_status,
                last_error_stage, last_error_message
         from public.content_processing_requests where id = $1`,
        [processingRequestId],
      );
      return rows[0];
    },
  };
}

const completesEnrichment = (write: RequestWrite) =>
  write.enrichment_status === "completed";
const startsEnrichment = (write: RequestWrite) =>
  write.enrichment_status === "running";

it("does not repeat a finished enrichment when its result was not recorded", async () => {
  let failures = 1;
  const save = await setup(
    (write) => completesEnrichment(write) && failures-- > 0,
  );

  await expect(save.enrich({ bestEffort: true })).resolves.toMatchObject({
    success: true,
  });

  expect(save.provider.calls).toBe(1);
  expect(await save.readRequest()).toMatchObject({
    enrichment_status: "completed",
    last_error_message: null,
  });
}, 60_000);

it("shows a failed enrichment stage when its result can never be recorded", async () => {
  const save = await setup(completesEnrichment);

  await expect(save.enrich({ bestEffort: false })).rejects.toMatchObject({
    message: "write failed",
  });

  expect(save.provider.calls).toBe(1);
  expect(await save.readRequest()).toMatchObject({
    current_stage: "enrichment",
    overall_status: "failed",
    enrichment_status: "failed",
    last_error_stage: "enrichment",
  });
}, 60_000);

it("fails the request visibly when the enrichment cannot start", async () => {
  const save = await setup(startsEnrichment);

  await expect(save.enrich({ bestEffort: true })).resolves.toBeNull();

  expect(save.provider.calls).toBe(0);
  expect(await save.readRequest()).toMatchObject({
    overall_status: "failed",
    last_error_stage: "fetch",
    last_error_message: "write failed",
  });
}, 60_000);

it("still tries a failed enrichment three times", async () => {
  const save = await setup(() => false);
  save.provider.answers = [
    () => {
      throw new Error("provider threw");
    },
    () => Promise.reject(new Error("provider rejected")),
    async () => save.enriched,
  ];

  await expect(save.enrich({ bestEffort: true })).resolves.toMatchObject({
    success: true,
  });
  expect(save.provider.calls).toBe(3);
  expect(await save.readRequest()).toMatchObject({
    enrichment_status: "completed",
  });

  save.provider.calls = 0;
  save.provider.answers = [() => Promise.reject(new Error("no provider"))];
  await expect(save.enrich({ bestEffort: true })).resolves.toBeNull();
  expect(save.provider.calls).toBe(3);
  expect(await save.readRequest()).toMatchObject({
    overall_status: "failed",
    enrichment_status: "failed",
    last_error_message: "no provider",
  });
}, 60_000);

it("does not repeat a finished enrichment when the indexing after it failed", async () => {
  const save = await setup(() => false);
  save.provider.answers = [
    async () => {
      await backend.db.query(
        `update public.content_processing_requests
         set current_stage = 'indexing', overall_status = 'failed',
             indexing_status = 'failed', last_error_stage = 'indexing',
             last_error_message = 'vector store is away' where id = $1`,
        [save.processingRequestId],
      );
      throw new Error("vector store is away");
    },
  ];

  await expect(
    save.enrich({ bestEffort: false, waitForIndexing: true }),
  ).rejects.toThrow("vector store is away");

  expect(save.provider.calls).toBe(1);
  expect(await save.readRequest()).toMatchObject({
    current_stage: "indexing",
    overall_status: "failed",
    last_error_stage: "indexing",
    last_error_message: "vector store is away",
  });
}, 60_000);
