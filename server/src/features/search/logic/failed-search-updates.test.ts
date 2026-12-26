/**
 * Changes of the readers of content that the search index missed. The
 * database, its triggers, the queue and Qdrant are real.
 */
import { randomUUID } from "node:crypto";
import { Effect, Fiber } from "effect";
import { expect, onTestFinished, test } from "vitest";
import { UsersStorage } from "@app/common/features/users/storage/users-storage";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import { createTestBackend } from "../../core/tests/api";
import { holdRequests } from "../../core/tests/held-request";
import { createTestBackendServices } from "../../core/tests/test-services";
import { saveUserLibraryEntry } from "../../page-interactions/handlers/save-user-library-entry";
import { setAnnotationPrivate } from "../../page-interactions/handlers/set-annotation-private";
import { QdrantSearchStorage } from "../storage/qdrant-search-storage";
import { QdrantSearchSyncStorage } from "../storage/qdrant-search-sync-storage";
import { QdrantChunkIndexingLogicPlugin } from "./qdrant-chunk-indexing-logic-plugin";
import { QdrantSearchSyncLogic } from "./qdrant-search-sync-logic";

const CLOSED_PORT = "http://127.0.0.1:1";

async function setUp() {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  pointBackendCodeAtNamespace(backend);
  process.env.MEMEX_DIRECT_DATABASE_URL = backend.stack.databaseUrl;
  process.env.QDRANT_URL = CLOSED_PORT;
  const owner = await backend.createUser();
  const reader = await backend.createUser();
  const { db, storage } = setupDatabaseDeps({
    services: createTestBackendServices(),
  });
  const openIndex = (send: typeof fetch = fetch) =>
    new QdrantSearchStorage({
      endpoint: backend.stack.qdrantUrl,
      apiKey: backend.stack.qdrantApiKey,
      collection: backend.stack.qdrantCollection,
      fetch: send,
    });
  const searchQdrant = openIndex();
  await Effect.runPromise(searchQdrant.ensureCollection());

  const addContent = async (
    type: "web" | "annotation",
    text: string,
    members = [owner],
  ) => {
    const contentId = randomUUID();
    onTestFinished(async () => {
      await Effect.runPromise(searchQdrant.deleteContentPoints(contentId));
      await backend.db.query(
        "delete from public.content_entities where id = $1",
        [contentId],
      );
    });
    await backend.db.query(
      `insert into public.content_entities (id, type, user_id, metadata)
       values ($1, $2, $3, $4)`,
      [
        contentId,
        type,
        type === "web" ? null : owner.id,
        { title: text, private: false },
      ],
    );
    await backend.db.query(
      `insert into public.user_content_entities (user_id, content_id)
       select unnest($1::uuid[]), $2`,
      [members.map(({ id }) => id), contentId],
    );
    const { rows } = await backend.db.query<{ id: string }>(
      `insert into public.content_search_chunks
         (content_entity_id, chunk_type, ordinal, text, strategy_key, strategy_version)
       values ($1, 'text', 0, $2, 'canonical-chunks', 1) returning id`,
      [contentId, text],
    );
    await Effect.runPromise(
      new QdrantChunkIndexingLogicPlugin({
        storage: { search: storage.search, searchQdrant },
        services: {},
      }).syncEntity({
        entityId: contentId,
        chunks: [{ id: rows[0]!.id, text, chunk_type: "text" }],
      }),
    );
    return contentId;
  };
  const readState = async (contentId: string) => {
    const { rows } = await backend.db.query<{ isPending: boolean }>(
      `select revision > indexed_revision as "isPending"
         from public.qdrant_search_sync_queue where content_id = $1`,
      [contentId],
    );
    const points = await backend.qdrantPoints({
      must: [{ key: "content_id", match: { value: contentId } }],
    });
    return {
      ...rows[0],
      readers: points.map(({ payload }) => payload.user_ids),
    };
  };
  /** One round of the queue, as the worker runs it, with this content first. */
  const runQueue = async (contentId: string) => {
    await backend.db.query(
      `update public.qdrant_search_sync_queue
       set available_at = '2001-01-01' where content_id = $1`,
      [contentId],
    );
    let rounds = 0;
    await Effect.runPromise(
      new QdrantSearchSyncLogic({
        services: {},
        storage: {
          searchQdrant,
          searchQdrantSync: new QdrantSearchSyncStorage({
            db: backend.serviceClient,
          }),
        },
      }).drainEffect({ concurrency: 1, shouldStop: () => rounds++ > 0 }),
    );
  };
  const depsOf = (userId: string) => ({
    ...setupDatabaseDeps({ services: createTestBackendServices() }),
    userId,
    isServiceRequest: false,
    request: new Request(backend.stack.apiUrl),
    getApiUrl: () => backend.stack.apiUrl,
  });
  return {
    addContent,
    db,
    deleteSignIn: (userId: string) =>
      backend.db.query('delete from memex_auth."user" where id = $1', [userId]),
    depsOf,
    openIndex,
    owner,
    reader,
    readState,
    runQueue,
    search: storage.search,
  };
}

test("the queue repeats a library save that search missed", async () => {
  const { addContent, depsOf, owner, reader, readState, runQueue } =
    await setUp();
  const page = await addContent("web", "Attention Is All You Need");

  await expect(
    saveUserLibraryEntry({ contentEntityId: page }, depsOf(reader.id)),
  ).rejects.toThrow("fetch failed");
  expect(await readState(page)).toEqual({
    isPending: true,
    readers: [[owner.id]],
  });

  await runQueue(page);
  expect(await readState(page)).toEqual({
    isPending: false,
    readers: [[owner.id, reader.id].toSorted()],
  });
}, 60_000);

test("the queue repeats a change of privacy that search missed", async () => {
  const { addContent, depsOf, owner, reader, readState, runQueue } =
    await setUp();
  const note = await addContent("annotation", "Compare this with RNNs.", [
    owner,
    reader,
  ]);
  expect((await readState(note)).readers).toEqual([
    [owner.id, reader.id].toSorted(),
  ]);

  await expect(
    setAnnotationPrivate(
      { annotationId: note, isPrivate: true },
      depsOf(owner.id),
    ),
  ).rejects.toThrow("fetch failed");
  expect(await readState(note)).toMatchObject({ isPending: true });

  await runQueue(note);
  expect(await readState(note)).toEqual({
    isPending: false,
    readers: [[owner.id]],
  });
}, 60_000);

test("a stop during a change of the readers lets it finish", async () => {
  const { addContent, db, openIndex, owner, reader, readState, search } =
    await setUp();
  const page = await addContent("web", "Attention Is All You Need");
  const { error } = await db
    .from("user_content_entities")
    .insert({ user_id: reader.id, content_id: page });
  expect(error).toBeNull();
  const write = holdRequests(({ body }) => body.includes(page));
  const update = Effect.runFork(
    new QdrantChunkIndexingLogicPlugin({
      storage: { search, searchQdrant: openIndex(write.fetch) },
      services: {},
    }).syncSearchContentUserIds({ contentId: page }),
  );
  await write.reached;
  const stop = Effect.runPromise(Fiber.interrupt(update));
  write.release();
  await stop;

  expect(await readState(page)).toEqual({
    isPending: false,
    readers: [[owner.id, reader.id].toSorted()],
  });
}, 60_000);

test("one failed update of a deleted account does not stop the others", async () => {
  const {
    addContent,
    db,
    deleteSignIn,
    openIndex,
    owner,
    reader,
    readState,
    runQueue,
    search,
  } = await setUp();
  const failing = await addContent("annotation", "Compare this with RNNs.");
  const note = await addContent("annotation", "Read section 3 again.");
  const page = await addContent("web", "Attention Is All You Need", [
    owner,
    reader,
  ]);
  const indexing = new QdrantChunkIndexingLogicPlugin({
    storage: {
      search,
      searchQdrant: openIndex((input, init) =>
        String(init?.body).includes(failing)
          ? Promise.reject(new TypeError("fetch failed"))
          : fetch(input, init),
      ),
    },
    services: {},
  });
  await new UsersStorage({ storage: db }).deleteUserData(owner.id);
  await deleteSignIn(owner.id);

  await expect(
    Effect.runPromise(
      indexing.syncDeletedUserSearchIndex({
        ownedContentIds: [failing, note],
        libraryContentIds: [page],
      }),
    ),
  ).rejects.toThrow("fetch failed");
  expect(await readState(note)).toEqual({ isPending: false, readers: [] });
  expect(await readState(page)).toEqual({
    isPending: false,
    readers: [[reader.id]],
  });
  expect(await readState(failing)).toEqual({
    isPending: true,
    readers: [[owner.id]],
  });

  // The content row is gone. The queue still removes its points.
  await runQueue(failing);
  expect(await readState(failing)).toEqual({ isPending: false, readers: [] });
}, 60_000);
