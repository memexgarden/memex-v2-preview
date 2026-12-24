/**
 * Entity extraction that stops while it stores a paid answer. Logic, Storage
 * and the database are real. The only double is the model, because each
 * request costs credits.
 */
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { loadFacebookTomBilyeuPostFixture } from "@app/common/features/testing/utils/facebook-fixtures";
import { expect, onTestFinished, test } from "vitest";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import { createNamedEntityIndexingWorkflow } from "../../core/live/create-named-entity-indexing-workflow";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend } from "../../core/tests/api";
import { holdRequests } from "../../core/tests/held-request";
import { TestOpenRouterService } from "../../core/tests/test-open-router-service";
import { createTestBackendServices } from "../../core/tests/test-services";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { loadYoutubeTweetReferenceFixture } from "../../youtube/testing/fixtures";

const { transcriptSegments } = loadYoutubeTweetReferenceFixture();
const transcriptPart = (from: number, to: number) =>
  transcriptSegments
    .slice(from, to)
    .map(({ text }) => text)
    .join(" ");
/** Recorded texts, each with a name in it. Each is long enough for a batch. */
const NAMED = [
  {
    name: "Quest Nutrition",
    kind: "organization",
    text: loadFacebookTomBilyeuPostFixture().expected.text,
  },
  { name: "Claire", kind: "person", text: transcriptPart(0, 60) },
  { name: "Lenny", kind: "person", text: transcriptPart(60, 120) },
];

test("stores an answer that arrived before the stop, so it is not paid again", async () => {
  const backend = await createTestBackend();
  pointBackendCodeAtNamespace(backend);
  onTestFinished(async () => {
    await backend.close();
  });
  const user = await backend.createUser({ initialize: false });
  const content = await backend.db.query<{ id: string }>(
    `insert into public.content_entities (type, user_id, metadata)
     values ('facebook', $1, '{}') returning id`,
    [user.id],
  );
  const contentId = content.rows[0]!.id;
  for (const [ordinal, { text }] of NAMED.entries()) {
    await backend.db.query(
      `insert into public.content_search_chunks
         (content_entity_id, chunk_type, ordinal, text, strategy_key, strategy_version)
       values ($1, 'text', $2, $3, 'canonical-chunks', 1)`,
      [contentId, ordinal, text],
    );
  }
  const queued = await backend.db.query<{ id: string }>(
    `select public.enqueue_named_entity_indexing_job($1, $2, gen_random_uuid())
       as id`,
    [contentId, user.id],
  );
  const jobId = queued.rows[0]!.id;

  const asked: string[] = [];
  const openRouter = new TestOpenRouterService();
  openRouter.setMockResponse("chat", async ({ messages }) => {
    const prompt = messages.find(({ role }) => role === "user")!.content;
    const { units } = JSON.parse(String(prompt)) as {
      units: { unitId: string; text: string }[];
    };
    asked.push(...units.map(({ text }) => text));
    const mentions = units.flatMap(({ unitId, text }) =>
      NAMED.filter((named) => text.includes(named.text)).map(
        ({ name, kind }) => ({
          unitId,
          mentionText: name,
          canonicalNameGuess: name,
          kind,
          extractionCertainty: "likely",
        }),
      ),
    );
    return { content: JSON.stringify({ mentions }) };
  });
  const startProcess = (fetchImpl?: typeof fetch) =>
    createNamedEntityIndexingWorkflow(
      setupDatabaseDeps({
        services: {
          ...createTestBackendServices({ openRouter }),
          logger: new MemoryLoggerService(),
        },
        fetch: fetchImpl,
      }),
      { extractionRequestConcurrency: 1 },
    );
  const readBatches = async () => {
    const { rows } = await backend.db.query(
      `select b.status, array_remove(array_agg(m.mention_text), null) as names
       from public.named_entity_extraction_batch_jobs b
       left join public.named_entity_staged_mentions m on m.batch_job_id = b.id
       where b.parent_job_id = $1 group by b.id order by b.batch_index`,
      [jobId],
    );
    return rows;
  };

  const mentionWrite = holdRequests(
    ({ url, method }) =>
      method === "POST" && url.includes("/named_entity_staged_mentions"),
  );
  const controller = new AbortController();
  const run = runBoundaryEffect(
    startProcess(mentionWrite.fetch).indexJob(jobId),
    { signal: controller.signal },
  );
  const stopped = expect(run).rejects.toThrow("Request cancelled");
  await mentionWrite.reached;
  controller.abort();
  mentionWrite.release();
  await stopped;

  expect(asked).toHaveLength(1);
  const answered = NAMED.find(({ text }) => asked[0]!.includes(text))!;
  const batches = await readBatches();
  expect(batches).toHaveLength(NAMED.length);
  expect(batches.filter(({ status }) => status === "completed")).toEqual([
    { status: "completed", names: [answered.name] },
  ]);

  await expect(runBoundaryEffect(startProcess().indexJob(jobId))).resolves.toBe(
    "completed",
  );
  expect(asked).toHaveLength(NAMED.length);
  expect(new Set(asked).size).toBe(NAMED.length);
  const stored = await backend.db.query(
    `select e.canonical_name as name
     from public.content_entity_named_entities c
     join public.named_entities e on e.id = c.named_entity_id
     where c.content_entity_id = $1`,
    [contentId],
  );
  expect(stored.rows.map(({ name }) => name).toSorted()).toEqual(
    NAMED.map(({ name }) => name).toSorted(),
  );
}, 60_000);
