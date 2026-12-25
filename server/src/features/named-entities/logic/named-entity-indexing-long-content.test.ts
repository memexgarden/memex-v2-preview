/**
 * Entity extraction of content with more search chunks than one answer of the
 * database can hold. The only double is the model, because it costs credits.
 */
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { loadFacebookTomBilyeuPostFixture } from "@app/common/features/testing/utils/facebook-fixtures";
import { expect, onTestFinished, test } from "vitest";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import { createNamedEntityIndexingWorkflow } from "../../core/live/create-named-entity-indexing-workflow";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend } from "../../core/tests/api";
import { TestOpenRouterService } from "../../core/tests/test-open-router-service";
import { createTestBackendServices } from "../../core/tests/test-services";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { NamedEntityIndexingStorage } from "../storage/named-entity-indexing-storage";

const CHUNK_COUNT = 1_050;
/** The recorded post names a company. It is the end of the content. */
const LAST_TEXT = loadFacebookTomBilyeuPostFixture().expected.text;

async function setup() {
  const backend = await createTestBackend();
  pointBackendCodeAtNamespace(backend);
  onTestFinished(() => backend.close());
  const user = await backend.createUser({ initialize: false });
  const content = await backend.db.query<{ id: string }>(
    `insert into public.content_entities (type, user_id, metadata)
     values ('facebook', $1, '{}') returning id`,
    [user.id],
  );
  const contentId = content.rows[0]!.id;
  await backend.db.query(
    `insert into public.content_search_chunks
       (content_entity_id, chunk_type, ordinal, text, strategy_key, strategy_version)
     select $1, 'text', part,
            case when part = $2::int - 1 then $3 else 'and part ' || part end,
            'canonical-chunks', 1
       from generate_series(0, $2::int - 1) part`,
    [contentId, CHUNK_COUNT, LAST_TEXT],
  );
  const queued = await backend.db.query<{ id: string }>(
    `select public.enqueue_named_entity_indexing_job($1, $2, gen_random_uuid())
       as id`,
    [contentId, user.id],
  );
  return { backend, contentId, jobId: queued.rows[0]!.id, userId: user.id };
}

test("finds a name at the end of content with more than 1,000 chunks", async () => {
  const { backend, contentId, jobId } = await setup();
  const openRouter = new TestOpenRouterService();
  openRouter.setMockResponse("chat", async ({ messages }) => {
    const prompt = messages.find(({ role }) => role === "user")!.content;
    const { units } = JSON.parse(String(prompt)) as {
      units: { unitId: string; text: string }[];
    };
    const mentions = units
      .filter(({ text }) => text.includes(LAST_TEXT))
      .map(({ unitId }) => ({
        unitId,
        mentionText: "Quest Nutrition",
        canonicalNameGuess: "Quest Nutrition",
        kind: "organization",
        extractionCertainty: "likely",
      }));
    return { content: JSON.stringify({ mentions }) };
  });
  const deps = setupDatabaseDeps({
    services: {
      ...createTestBackendServices({ openRouter }),
      logger: new MemoryLoggerService(),
    },
  });

  const chunks = await runBoundaryEffect(
    new NamedEntityIndexingStorage({ db: deps.db }).loadSearchChunks(contentId),
  );
  expect(chunks.map(({ ordinal }) => ordinal)).toEqual(
    Array.from({ length: CHUNK_COUNT }, (_, ordinal) => ordinal),
  );

  await runBoundaryEffect(
    createNamedEntityIndexingWorkflow(deps, {
      extractionRequestConcurrency: 1,
    }).indexJob(jobId),
  );
  const stored = await backend.db.query(
    `select e.canonical_name as name
     from public.content_entity_named_entities c
     join public.named_entities e on e.id = c.named_entity_id
     where c.content_entity_id = $1`,
    [contentId],
  );
  expect(stored.rows).toEqual([{ name: "Quest Nutrition" }]);
}, 60_000);

async function addBatches({
  backend,
  jobId,
  contentId,
  userId,
  status = "pending",
}: Awaited<ReturnType<typeof setup>> & { status?: string }) {
  await backend.db.query(
    `insert into public.named_entity_extraction_batch_jobs
       (parent_job_id, content_entity_id, user_id, status, batch_index, units)
     select $1, $2, $3, $4, part, jsonb_build_array(part)
       from generate_series(0, $5::int - 1) part`,
    [jobId, contentId, userId, status, CHUNK_COUNT],
  );
}

test("reads all batches of a job with more than 1,000 batches", async () => {
  const { backend, contentId, jobId, userId } = await setup();
  await addBatches({ backend, jobId, contentId, userId });
  const { db } = setupDatabaseDeps({ services: createTestBackendServices() });
  const storage = new NamedEntityIndexingStorage({ db });
  const inOrder = Array.from({ length: CHUNK_COUNT }, (_, index) => index);

  const unfinished = await runBoundaryEffect(
    storage.loadUnfinishedExtractionBatches(jobId),
  );
  expect(unfinished.map(({ batchIndex }) => batchIndex)).toEqual(inOrder);
  expect(
    await runBoundaryEffect(storage.loadExtractionBatchUnits(jobId)),
  ).toEqual(inOrder.map((index) => [index]));
}, 60_000);

test.each([
  { read: "search chunks", table: "content_search_chunks", hasBatches: false },
  {
    read: "batch units",
    table: "named_entity_extraction_batch_jobs",
    hasBatches: true,
  },
])(
  "a stopped job sends no further page of its $read",
  async ({ table, hasBatches }) => {
    const job = await setup();
    if (hasBatches) await addBatches({ ...job, status: "completed" });
    const stop = new AbortController();
    const pages: string[] = [];
    const deps = setupDatabaseDeps({
      services: {
        ...createTestBackendServices(),
        logger: new MemoryLoggerService(),
      },
      fetch: async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input);
        const isPage =
          url.pathname.endsWith(`/${table}`) &&
          url.searchParams.has("id") &&
          !url.searchParams.has("status");
        if (isPage) pages.push(url.search);
        const response = await fetch(input, init);
        // The first page has arrived, so only the stop can prevent the next.
        if (isPage) stop.abort();
        return response;
      },
    });

    await expect(
      runBoundaryEffect(
        createNamedEntityIndexingWorkflow(deps, {
          extractionRequestConcurrency: 1,
        }).indexJob(job.jobId),
        { signal: stop.signal },
      ),
    ).rejects.toThrow("Request cancelled");
    // Time in which a read that outlives the stop asks for its next page.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(pages).toHaveLength(1);
  },
  60_000,
);
