import { fork } from "node:child_process";
import { once } from "node:events";
import { loadFacebookTomBilyeuPostFixture } from "@app/common/features/testing/utils/facebook-fixtures";
import { expect, onTestFinished, test } from "vitest";
import { createTestBackend } from "../../core/tests/api";
import { holdRequests } from "../../core/tests/held-request";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { QdrantSearchStorage } from "../storage/qdrant-search-storage";
import { QdrantSearchSyncStorage } from "../storage/qdrant-search-sync-storage";
import { QdrantSearchSyncLogic } from "./qdrant-search-sync-logic";

const PARAGRAPHS = loadFacebookTomBilyeuPostFixture()
  .expected.text.split("\n\n")
  .slice(0, 4);

async function setup(count: number) {
  const backend = await createTestBackend();
  const user = await backend.createUser({ initialize: false });
  const contentIds: string[] = [];
  const createLogic = (fetchImpl: typeof fetch) => {
    const searchQdrant = new QdrantSearchStorage({
      endpoint: backend.stack.qdrantUrl,
      apiKey: backend.stack.qdrantApiKey,
      collection: backend.stack.qdrantCollection,
      fetch: fetchImpl,
    });
    const logic = new QdrantSearchSyncLogic({
      services: {},
      storage: {
        searchQdrant,
        searchQdrantSync: new QdrantSearchSyncStorage({
          db: backend.serviceClient,
        }),
      },
    });
    return { logic, searchQdrant };
  };
  const { searchQdrant, logic: nextLogic } = createLogic(fetch);
  await runBoundaryEffect(searchQdrant.ensureCollection());
  // As in production. Without it, a drain only removes points.
  const { rows: settings } = await backend.db.query<{ full_corpus: boolean }>(
    "select full_corpus from public.qdrant_search_sync_settings where id",
  );
  const setFullCorpus = (value: boolean) =>
    backend.db.query(
      "update public.qdrant_search_sync_settings set full_corpus = $1 where id",
      [value],
    );
  onTestFinished(async () => {
    for (const contentId of contentIds) {
      await runBoundaryEffect(searchQdrant.deleteContentPoints(contentId));
    }
    await setFullCorpus(settings[0]!.full_corpus);
    await backend.close();
  });
  await setFullCorpus(true);
  for (const [index, text] of PARAGRAPHS.slice(0, count).entries()) {
    const { rows } = await backend.db.query<{ id: string }>(
      `insert into public.content_entities (type, user_id, metadata)
       values ('facebook', $1, $2::jsonb) returning id`,
      [user.id, JSON.stringify({ text })],
    );
    const contentId = rows[0]!.id;
    contentIds.push(contentId);
    await backend.db.query(
      "insert into public.user_content_entities (user_id, content_id) values ($1, $2)",
      [user.id, contentId],
    );
    await backend.db.query(
      `insert into public.content_search_chunks
         (content_entity_id, chunk_type, ordinal, text, strategy_key, strategy_version)
       values ($1, 'text', 0, $2, 'canonical-chunks', 1)`,
      [contentId, text],
    );
    // The oldest changes go first, before those of tests that run together.
    await backend.db.query(
      `update public.qdrant_search_sync_queue
       set available_at = timestamptz '2001-01-01' + $2 * interval '1 second'
       where content_id = $1`,
      [contentId, index],
    );
  }
  return { backend, contentIds, createLogic, nextLogic };
}

test("a stop finishes the claimed items and claims no other", async () => {
  const { backend, contentIds, createLogic, nextLogic } = await setup(4);
  const readQueue = async () => {
    const { rows } = await backend.db.query(
      `select content_id, indexed_revision = revision as is_synced,
              claim_id is not null as is_claimed
       from public.qdrant_search_sync_queue
       where content_id = any($1) order by available_at, content_id`,
      [contentIds],
    );
    return new Map(rows.map(({ content_id, ...row }) => [content_id, row]));
  };
  const readPointContents = async () => {
    const points = await backend.qdrantPoints({
      must: [{ key: "content_id", match: { any: contentIds } }],
    });
    return points.map(({ payload }) => payload.content_id).toSorted();
  };

  const cleanup = holdRequests(
    ({ url, body }) =>
      url.includes("/points/delete") &&
      contentIds.some((contentId) => body.includes(contentId)),
  );
  const controller = new AbortController();
  const drain = runBoundaryEffect(
    createLogic(cleanup.fetch).logic.drainEffect({ concurrency: 2 }),
    { signal: controller.signal },
  );
  const stopped = expect(drain).rejects.toThrow("Request cancelled");
  await Promise.race([
    cleanup.reached,
    drain.then(() => expect.unreachable("The drain ended without a write")),
  ]);
  controller.abort();
  cleanup.release();
  await stopped;

  const finished = { is_synced: true, is_claimed: false };
  const waiting = { is_synced: false, is_claimed: false };
  const queue = await readQueue();
  expect(contentIds.map((contentId) => queue.get(contentId))).toEqual([
    finished,
    finished,
    waiting,
    waiting,
  ]);
  expect(await readPointContents()).toEqual(contentIds.slice(0, 2).toSorted());

  // One round for the two waiting items. A full drain would also index all that
  // earlier tests left in the queue, which takes a minute on a slow machine.
  let rounds = 0;
  await runBoundaryEffect(
    nextLogic.drainEffect({ concurrency: 2, shouldStop: () => rounds++ > 0 }),
  );
  expect([...(await readQueue()).values()]).toEqual(
    contentIds.map(() => finished),
  );
  expect(await readPointContents()).toEqual(contentIds.toSorted());
}, 60_000);

test("a killed writer holds its claim until explicit recovery replays the accepted point", async () => {
  const { backend, contentIds, nextLogic } = await setup(2);
  const contentId = contentIds[0]!;
  const readQueue = async () => {
    const { rows } = await backend.db.query<{
      claim_id: string | null;
      write_started: boolean;
      ready: boolean;
      revision: number;
      chunk_id: string;
    }>(
      `select q.claim_id, q.write_started, q.indexed_revision = q.revision as ready,
              q.revision::int, c.id as chunk_id
       from public.qdrant_search_sync_queue q
       join public.content_search_chunks c on c.content_entity_id = q.content_id
       where q.content_id = $1`,
      [contentId],
    );
    return rows[0]!;
  };
  const readPoints = () =>
    backend.qdrantPoints({
      must: [{ key: "content_id", match: { value: contentId } }],
    });
  const writer = fork(
    new URL("./test-qdrant-sync-writer.ts", import.meta.url),
    [contentId],
    {
      execArgv: ["--import", "tsx"],
      timeout: 30_000,
    },
  );
  const exit = once(writer, "exit");
  let accepted;
  let pending;
  try {
    const [message] = await Promise.race([once(writer, "message"), exit]);
    expect(message).toBe(contentId);
    accepted = await readPoints();
    pending = await readQueue();
  } finally {
    writer.kill("SIGKILL");
    expect(await exit).toEqual([null, "SIGKILL"]);
  }
  expect(await readQueue()).toEqual(pending);
  expect(pending).toMatchObject({ write_started: true, ready: false });
  const claimId = pending.claim_id;
  if (!claimId) throw new Error("The killed writer lost its claim");
  expect(accepted).toMatchObject([
    {
      id: pending.chunk_id,
      payload: { content_id: contentId, revision: pending.revision },
    },
  ]);

  // Only claims that have not started writing expire after 15 minutes.
  await backend.db.query(
    "update public.qdrant_search_sync_queue set claimed_at = now() - interval '16 minutes' where claim_id = $1",
    [claimId],
  );
  const drainOne = async () => {
    let rounds = 0;
    expect(
      await nextLogic.drain({ concurrency: 1, shouldStop: () => rounds++ > 0 }),
    ).toMatchObject({ claimed: 1, completed: 1, failed: 0 });
  };
  await drainOne();
  await expect(
    nextLogic.recover({ claimId, writersStopped: false }),
  ).rejects.toThrow("Stop the old worker");
  expect(await readQueue()).toEqual(pending);
  expect(await nextLogic.recover({ claimId, writersStopped: true })).toBe(true);
  expect(await readQueue()).toEqual({
    ...pending,
    claim_id: null,
    write_started: false,
  });

  // Prioritize the recovered row over unrelated work in a shared test queue.
  await backend.db.query(
    "update public.qdrant_search_sync_queue set available_at = timestamptz '2001-01-01' where content_id = $1",
    [contentId],
  );
  await drainOne();
  expect(await readQueue()).toEqual({
    ...pending,
    claim_id: null,
    write_started: false,
    ready: true,
  });
  expect(await readPoints()).toEqual(accepted);
}, 60_000);
