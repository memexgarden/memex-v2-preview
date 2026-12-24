/**
 * Indexing that stops in the middle, and the run that continues it. Logic,
 * Storage, the database and the search index are real. The only double is the
 * model that makes the embeddings, because each embedding costs credits.
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend, type TestBackend } from "../../core/tests/api";
import { createDeterministicEmbedding } from "../../core/tests/test-open-router-responses";
import { createTestBackendServices } from "../../core/tests/test-services";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { indexContentEffect } from "../handlers/index-content";
import { resumeContentIndexing } from "../utils/resume-content-indexing";

let backend: TestBackend;

beforeAll(async () => {
  backend = await createTestBackend();
  pointBackendCodeAtNamespace(backend);
});

afterAll(() => backend.close());

const MESSAGES = Array.from(
  { length: 30 },
  (_, index) => `Sourdough question number ${index + 1}`,
);

async function createContent(type: string, metadata: object) {
  const user = await backend.createUser({ initialize: false });
  const { rows } = await backend.db.query<{ id: string }>(
    `insert into public.content_entities (type, user_id, external_id, metadata)
     values ($1, $2, gen_random_uuid(), $3::jsonb) returning id`,
    [type, user.id, JSON.stringify(metadata)],
  );
  const contentId = rows[0]!.id;
  return {
    userId: user.id,
    contentId,
    /** The dependencies of one process, with the texts that it embedded. */
    startProcess(answer: () => Promise<void> = async () => undefined) {
      const embedded: string[] = [];
      const services = {
        ...createTestBackendServices(),
        logger: new MemoryLoggerService(),
        contentEmbeddingConcurrency: 1,
      };
      services.openRouter.generateEmbedding = async (text: string) => {
        embedded.push(text);
        await answer();
        return createDeterministicEmbedding(text);
      };
      return {
        embedded,
        deps: {
          ...setupDatabaseDeps({ services }),
          userId: user.id,
          isServiceRequest: true,
          request: new Request(backend.stack.apiUrl),
          getApiUrl: () => backend.stack.apiUrl,
        },
      };
    },
    async readChunks() {
      const chunks = await backend.db.query<{ text: string; done: boolean }>(
        `select public.chunk_text(c) as text, c.model_version is not null as done
         from public.content_search_chunks c
         where c.content_entity_id = $1 order by c.chunk_type desc, c.ordinal`,
        [contentId],
      );
      return chunks.rows;
    },
  };
}

it("keeps the embeddings of the running batch at a stop, and the next run makes only the others", async () => {
  const chat = await createContent("chatThread", {
    title: "Sourdough",
    message_schema_version: 2,
  });
  await backend.db.query(
    `insert into public.chat_thread_messages
       (thread_id, id, user_id, resource_id, role, type, content, created_at)
     select $1, 'message-' || n, $2::uuid, $2::text, 'user', 'text',
       jsonb_build_object('format', 2, 'parts', jsonb_build_array(
         jsonb_build_object('type', 'text', 'text', text))), now()
     from unnest($3::text[]) with ordinality as m(text, n)`,
    [chat.contentId, chat.userId, MESSAGES],
  );
  const asked = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<void>();
  const stopped = chat.startProcess(() => {
    asked.resolve();
    return answer.promise;
  });
  const controller = new AbortController();
  const payload = { content_entity_id: chat.contentId, force: true };

  const run = runBoundaryEffect(indexContentEffect(payload, stopped.deps), {
    signal: controller.signal,
  });
  const ended = expect(run).rejects.toThrow("Request cancelled");
  await asked.promise;
  controller.abort();
  answer.resolve();
  await ended;

  const paid = stopped.embedded;
  expect(paid.length).toBeLessThan(MESSAGES.length);
  const chunks = await chat.readChunks();
  expect(chunks).toHaveLength(MESSAGES.length + 1);
  expect(chunks.filter(({ done }) => done).map(({ text }) => text)).toEqual(
    expect.arrayContaining(paid),
  );
  expect(chunks.filter(({ done }) => done)).toHaveLength(paid.length);

  const next = chat.startProcess();
  await expect(
    runBoundaryEffect(indexContentEffect(payload, next.deps)),
  ).resolves.toMatchObject({ success: true, embeddingUpdated: true });

  expect([...paid, ...next.embedded].toSorted()).toEqual(
    ["Sourdough", ...MESSAGES].toSorted(),
  );
  expect((await chat.readChunks()).every(({ done }) => done)).toBe(true);
}, 60_000);

it.each([
  ["no result", null],
  ["only the result of an earlier run", "2026-12-01T10:00:00.000Z"],
])(
  "indexes changed content again when the stopped run left %s",
  async (_case, checkpointStartedAt) => {
    const page = await createContent("web", {
      url: "https://en.wikipedia.org/wiki/Sourdough",
      title: "The first title",
    });
    const first = page.startProcess();
    await runBoundaryEffect(
      indexContentEffect({ content_entity_id: page.contentId }, first.deps),
    );
    expect(first.embedded).toContain("The first title");

    // The content changes, and its process stops before it writes a chunk.
    await backend.db.query(
      `update public.content_entities
       set metadata = metadata || '{"title": "The second title"}' where id = $1`,
      [page.contentId],
    );
    const { rows } = await backend.db.query<{ id: string }>(
      `insert into public.content_processing_requests
         (user_id, content_entity_id, content_type, original_payload, result_payload,
          current_stage, overall_status, fetch_status, enrichment_status,
          auto_tagging_status, indexing_status, indexing_attempts, indexing_started_at)
       values ($1, $2, 'web', '{}', $3::jsonb, 'indexing', 'running', 'completed',
         'completed', 'skipped', 'running', 1, now()) returning id`,
      [
        page.userId,
        page.contentId,
        JSON.stringify(
          checkpointStartedAt
            ? {
                indexingCheckpoint: {
                  indexingStartedAt: checkpointStartedAt,
                  result: { success: true, embeddingUpdated: true },
                },
              }
            : {},
        ),
      ],
    );
    const requestId = rows[0]!.id;

    const next = page.startProcess();
    await expect(
      resumeContentIndexing({
        deps: next.deps,
        processingRequestId: requestId,
      }),
    ).resolves.toBe(true);

    expect(next.embedded).toEqual(["The second title"]);
    const texts = (await page.readChunks()).map(({ text }) => text);
    expect(texts).toContain("The second title");
    expect(texts).not.toContain("The first title");
    const request = await backend.db.query(
      `select indexing_status, overall_status
       from public.content_processing_requests where id = $1`,
      [requestId],
    );
    expect(request.rows[0]).toEqual({
      indexing_status: "completed",
      overall_status: "completed",
    });
  },
  60_000,
);
