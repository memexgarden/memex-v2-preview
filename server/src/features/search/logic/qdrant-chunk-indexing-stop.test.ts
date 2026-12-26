/**
 * A stop while the chunks of a page go to the search index. Logic, Storage, the
 * database and the search index are real.
 */
import { Effect, Fiber } from "effect";
import { expect, onTestFinished, test } from "vitest";
import { createDirectSearchQueries } from "../utils/pg-direct";
import { createTestBackend } from "../../core/tests/api";
import { loadYoutubeTweetReferenceFixture } from "../../youtube/testing/fixtures";
import { QdrantSearchStorage } from "../storage/qdrant-search-storage";
import { SearchStorage } from "../storage/search-storage";
import { QdrantChunkIndexingLogicPlugin } from "./qdrant-chunk-indexing-logic-plugin";

const { transcriptSegments } = loadYoutubeTweetReferenceFixture();
/** Three requests of at most 64 chunks. */
const CHUNK_COUNT = 130;

async function setup() {
  const backend = await createTestBackend();
  const createStorage = (send: typeof fetch) =>
    new QdrantSearchStorage({
      endpoint: backend.stack.qdrantUrl,
      apiKey: backend.stack.qdrantApiKey,
      collection: backend.stack.qdrantCollection,
      fetch: send,
    });
  const searchQdrant = createStorage(fetch);
  await Effect.runPromise(searchQdrant.ensureCollection());
  const contentIds: string[] = [];
  onTestFinished(async () => {
    for (const contentId of contentIds)
      await Effect.runPromise(searchQdrant.deleteContentPoints(contentId));
    await backend.db.query(
      "delete from public.content_entities where id = any($1)",
      [contentIds],
    );
    await backend.close();
  });

  const createPage = async () => {
    const { rows } = await backend.db.query<{ id: string }>(
      `with page as (
         insert into public.content_entities (type) values ('web') returning id)
       insert into public.qdrant_search_sync_queue (content_id, revision)
       select id, 1 from page
       on conflict (content_id) do update set revision = 1
       returning content_id as id`,
    );
    const contentId = rows[0]!.id;
    contentIds.push(contentId);
    const chunks = Array.from({ length: CHUNK_COUNT }, (_, index) => ({
      id: crypto.randomUUID(),
      text: transcriptSegments[index % transcriptSegments.length]!.text,
      chunk_type: "text",
    }));
    const isOnPage = {
      must: [{ key: "content_id" as const, match: { value: contentId } }],
    };
    return {
      index: (send: typeof fetch = fetch) =>
        new QdrantChunkIndexingLogicPlugin({
          storage: {
            search: new SearchStorage({
              db: backend.serviceClient,
              directQueries: createDirectSearchQueries(() => undefined),
            }),
            searchQdrant: createStorage(send),
          },
          services: {},
        }).syncEntity({ entityId: contentId, chunks }),
      readState: async () => {
        const queue = await backend.db.query<{ pending: boolean }>(
          `select indexed_revision < revision as pending
           from public.qdrant_search_sync_queue where content_id = $1`,
          [contentId],
        );
        return {
          points: await Effect.runPromise(searchQdrant.countPoints(isOnPage)),
          isPending: queue.rows[0]!.pending,
        };
      },
    };
  };
  return { createPage };
}

test("a stop sends no later chunks and leaves the page for the next run", async () => {
  const { createPage } = await setup();
  const page = await createPage();
  const written = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<void>();
  const work = page.index(async (input, init) => {
    const response = await fetch(input, init);
    written.resolve();
    await answer.promise;
    return response;
  });

  const fiber = Effect.runFork(work);
  await written.promise;
  const stop = Effect.runPromise(Fiber.interrupt(fiber));
  answer.resolve();
  await stop;

  // The same work without a stop gives the stopped one time to go on.
  const other = await createPage();
  await Effect.runPromise(other.index());
  expect(await other.readState()).toEqual({
    points: CHUNK_COUNT,
    isPending: false,
  });
  expect(await page.readState()).toEqual({ points: 64, isPending: true });

  await Effect.runPromise(page.index());
  expect(await page.readState()).toEqual({
    points: CHUNK_COUNT,
    isPending: false,
  });
}, 60_000);
