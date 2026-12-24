/**
 * Indexing that stops in the middle, and the run that continues it. Logic,
 * Storage, the database and the search index are real. The only double is the
 * model that makes the embeddings, because each embedding costs credits.
 */
import { loadFacebookTomBilyeuPostFixture } from "@app/common/features/testing/utils/facebook-fixtures";
import { Client } from "pg";
import { afterAll, beforeAll, expect, it, onTestFinished, vi } from "vitest";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import { resumeInterruptedChatThreadIndexing } from "../../core/live/chat-thread-indexing";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { PostgresWorkOwnershipService } from "../../core/services/postgres-work-ownership-service";
import { createTestBackend, type TestBackend } from "../../core/tests/api";
import { createDeterministicEmbedding } from "../../core/tests/test-open-router-responses";
import { createTestBackendServices } from "../../core/tests/test-services";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { loadYoutubeTweetReferenceFixture } from "../../youtube/testing/fixtures";
import { indexContentEffect } from "../handlers/index-content";
import { resumeContentIndexing } from "../utils/resume-content-indexing";

let backend: TestBackend;

beforeAll(async () => {
  backend = await createTestBackend();
  pointBackendCodeAtNamespace(backend);
});

afterAll(() => backend.close());

const { videoInfo, transcriptSegments } = loadYoutubeTweetReferenceFixture();
/** Spoken sentences of a recorded video, which the user sends as messages. */
const MESSAGES = [
  ...new Set(transcriptSegments.map(({ text }) => text.trim())),
].slice(0, 30);
const TITLE = videoInfo.title!;
const [FIRST_TEXT, SECOND_TEXT] =
  loadFacebookTomBilyeuPostFixture().expected.text.split("\n\n");

async function createContent(
  type: string,
  metadata: object,
  updatedAt = new Date(),
) {
  const user = await backend.createUser({ initialize: false });
  const { rows } = await backend.db.query<{ id: string }>(
    `insert into public.content_entities
       (type, user_id, external_id, metadata, updated_at)
     values ($1, $2, gen_random_uuid(), $3::jsonb, $4) returning id`,
    [type, user.id, JSON.stringify(metadata), updatedAt],
  );
  const contentId = rows[0]!.id;
  return {
    userId: user.id,
    contentId,
    /** The dependencies of one process, with the texts that it embedded. */
    startProcess(
      answer: () => Promise<void> = async () => undefined,
      contentEmbeddingConcurrency = 1,
    ) {
      const embedded: string[] = [];
      const services = {
        ...createTestBackendServices(),
        logger: new MemoryLoggerService(),
        contentEmbeddingConcurrency,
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

async function createChat(title: string, messages: string[], updatedAt?: Date) {
  const chat = await createContent(
    "chatThread",
    { title, message_schema_version: 2 },
    updatedAt,
  );
  await backend.db.query(
    `insert into public.chat_thread_messages
       (thread_id, id, user_id, resource_id, role, type, content, created_at)
     select $1, 'message-' || n, $2::uuid, $2::text, 'user', 'text',
       jsonb_build_object('format', 2, 'parts', jsonb_build_array(
         jsonb_build_object('type', 'text', 'text', text))), now()
     from unnest($3::text[]) with ordinality as m(text, n)`,
    [chat.contentId, chat.userId, messages],
  );
  return chat;
}

it("keeps the embeddings of the running batch at a stop, and the next run makes only the others", async () => {
  const chat = await createChat(TITLE, MESSAGES);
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
    [TITLE, ...MESSAGES].toSorted(),
  );
  expect((await chat.readChunks()).every(({ done }) => done)).toBe(true);
}, 60_000);

it("a stop ends the running chats and starts no other", async () => {
  // The resume starts with the oldest change of the last 24 hours.
  const oldest = Date.now() - 23 * 3_600_000;
  const chats = await Promise.all(
    [0, 1, 2, 3].map((n) =>
      createChat(
        MESSAGES[2 * n]!,
        [MESSAGES[2 * n + 1]!],
        new Date(oldest + n * 1_000),
      ),
    ),
  );
  const chatIds = chats.map(({ contentId }) => contentId);
  onTestFinished(async () => {
    // A later run on this stack must not find these chats first.
    await backend.db.query(
      "delete from public.content_entities where id = any($1)",
      [chatIds],
    );
  });

  const answer = Promise.withResolvers<void>();
  const stopped = chats[0]!.startProcess(() => answer.promise, 8);
  stopped.deps.services.workOwnership = new PostgresWorkOwnershipService({
    createClient: async () =>
      new Client({ connectionString: backend.stack.databaseUrl }),
    onError: (error) => {
      throw error;
    },
  });
  const controller = new AbortController();
  const resume = runBoundaryEffect(
    resumeInterruptedChatThreadIndexing(stopped.deps),
    { signal: controller.signal },
  );
  const ended = expect(resume).rejects.toThrow("Request cancelled");
  const runningTexts = MESSAGES.slice(0, 4).toSorted();
  await vi.waitFor(
    () => expect(stopped.embedded.toSorted()).toEqual(runningTexts),
    20_000,
  );
  controller.abort();
  answer.resolve();
  await ended;

  expect(stopped.embedded.toSorted()).toEqual(runningTexts);
  const { rows } = await backend.db.query(
    `select e.lifecycle_status as status, count(c.id)::int as chunks
     from public.content_entities e
     left join public.content_search_chunks c
       on c.content_entity_id = e.id and c.model_version is not null
     where e.id = any($1) group by e.id
     order by array_position($1, e.id)`,
    [chatIds],
  );
  expect(rows).toEqual([
    { status: "indexing-done", chunks: 2 },
    { status: "indexing-done", chunks: 2 },
    { status: null, chunks: 0 },
    { status: null, chunks: 0 },
  ]);
}, 60_000);

it.each([
  ["no result", null],
  ["only the result of an earlier run", "2026-12-01T10:00:00.000Z"],
])(
  "indexes changed content again when the stopped run left %s",
  async (_case, checkpointStartedAt) => {
    const page = await createContent("facebook", { text: FIRST_TEXT });
    const first = page.startProcess();
    await runBoundaryEffect(
      indexContentEffect({ content_entity_id: page.contentId }, first.deps),
    );
    expect(first.embedded).toContain(FIRST_TEXT);

    // The content changes, and its process stops before it writes a chunk.
    await backend.db.query(
      `update public.content_entities
       set metadata = metadata || jsonb_build_object('text', $2::text)
       where id = $1`,
      [page.contentId, SECOND_TEXT],
    );
    const { rows } = await backend.db.query<{ id: string }>(
      `insert into public.content_processing_requests
         (user_id, content_entity_id, content_type, original_payload, result_payload,
          current_stage, overall_status, fetch_status, enrichment_status,
          auto_tagging_status, indexing_status, indexing_attempts, indexing_started_at)
       values ($1, $2, 'facebook', '{}', $3::jsonb, 'indexing', 'running', 'completed',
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

    expect(next.embedded).toEqual([SECOND_TEXT]);
    const texts = (await page.readChunks()).map(({ text }) => text);
    expect(texts).toContain(SECOND_TEXT);
    expect(texts).not.toContain(FIRST_TEXT);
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
