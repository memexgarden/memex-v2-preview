/** The database, Storage and all Logic are real. Outside services are doubles. */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { createBackendStorage } from "../../core/live/backend-storage";
import { openObjectStorage } from "../../core/live/object-storage";
import { createBackendWorkflows } from "../../core/live/workflows";
import { openIsolatedDatabase } from "../../core/tests/isolated-database";
import { createTestBackendServices } from "../../core/tests/test-services";
import { createTestWorkOwnership } from "../../core/tests/test-work-ownership";
import { QdrantSearchStorage } from "../../search/storage/qdrant-search-storage";
import { testQdrantHttp } from "../../search/utils/test-qdrant-http";
import { XSyncStorage } from "../../x-sync/storage/x-sync-storage";
import { mapSharedContentIdDeterministic } from "../utils/save-content-entity-shared";
import { saveContentEntity } from "./save-content-entity-logic";

const openQdrant = testQdrantHttp((config) => new QdrantSearchStorage(config));
let database: Awaited<ReturnType<typeof openIsolatedDatabase>>;

beforeAll(async () => {
  database = await openIsolatedDatabase();
}, 60_000);

afterAll(() => database?.close());

const urls = {
  twitterProfile: "https://x.com/",
  instagramProfile: "https://www.instagram.com/",
  youtube: "https://www.youtube.com/watch?v=",
  youtubeShorts: "https://www.youtube.com/shorts/",
};
type ContentType = keyof typeof urls;

/** Content that an earlier save stored completely. */
async function store(type: ContentType, name: string) {
  const id = await mapSharedContentIdDeterministic({ type, externalId: name });
  await database.query(
    `insert into public.content_entities
       (id, type, external_id, lifecycle_status, metadata)
     values ($1, $2, $3, 'enrichment-done', $4)`,
    [
      id,
      type,
      name,
      {
        url: urls[type] + name,
        author_name: `Stored ${type}`,
        author_handle: name,
        description: "Photos of the world",
        media: [{ type: "photo", url: "https://images.test/a.jpg" }],
      },
    ],
  );
  return id;
}

async function save(type: ContentType, name: string) {
  const { db } = database;
  const userId = await database.createUser();
  const context = {
    db,
    services: {
      ...createTestBackendServices({ db }),
      workOwnership: createTestWorkOwnership(),
    },
    getServerTimestamp: Date.now,
    storage: createBackendStorage({
      db,
      initDb: () => undefined,
      getServerTimestamp: Date.now,
      ...openObjectStorage({
        publicOrigin: "http://127.0.0.1:54321",
        serviceKey: randomUUID(),
        fetch: async () => Response.json({}),
      }),
      xSync: new XSyncStorage({ db, encryptionKey: "" }),
      searchQdrant: openQdrant().storage,
    }),
  } as unknown as Parameters<typeof createBackendWorkflows>[0];
  const tasks: Promise<unknown>[] = [];
  const deps = {
    ...context,
    ...createBackendWorkflows(context),
    userId,
    // The enrichment after the save is not part of these tests.
    invokeRegisteredFunction: async () => ({ success: true, entity: {} }),
    backgroundTaskTracker: {
      track: ({ promise }: { promise: Promise<unknown> }) =>
        void tasks.push(promise),
    },
  } as unknown as FunctionHandlerDeps;
  const { entity } = await saveContentEntity(
    {
      data: { type, external_id: name, url: urls[type] + name },
      skipBilling: true,
      waitForEnrichment: true,
      skipEnrichmentScheduling: true,
    } as never,
    deps,
  );
  // Waits for the work after the response of the save.
  while (tasks.length) await Promise.all(tasks.splice(0));
  const library = await database.query(
    `select content.id, content.type, content.metadata->>'author_name' as name
       from public.user_content_entities entry
       join public.content_entities content on content.id = entry.content_id
      where entry.user_id = $1`,
    [userId],
  );
  return { entity, library };
}

const cases = [
  { type: "twitterProfile", other: "instagramProfile", fetchedName: "onlyt" },
  {
    type: "instagramProfile",
    other: "twitterProfile",
    fetchedName: "Test Instagram Author",
  },
] as const;

test.each(cases)(
  "saves the $type when only the $other with this name is stored",
  async ({ type, other, fetchedName }) => {
    const name = `only${type.charAt(0)}`;
    await store(other, name);

    const { entity, library } = await save(type, name);

    expect(entity).toMatchObject({
      type,
      external_id: name,
      url: urls[type] + name,
    });
    expect(library).toEqual([{ id: entity.id, type, name: fetchedName }]);
  },
);

test.each(cases)(
  "saves the stored $type when the $other with this name is stored too",
  async ({ type, other }) => {
    const name = `both${type.charAt(0)}`;
    await store(other, name);
    const id = await store(type, name);

    const { entity, library } = await save(type, name);

    expect(entity).toMatchObject({ type, contentEntityId: id });
    expect(library).toEqual([{ id, type, name: `Stored ${type}` }]);
  },
);

test("a save of a video still uses its stored Short", async () => {
  const id = await store("youtubeShorts", "dQw4w9WgXcQ");

  const { library } = await save("youtube", "dQw4w9WgXcQ");

  expect(library).toEqual([
    { id, type: "youtubeShorts", name: "Stored youtubeShorts" },
  ]);
});
