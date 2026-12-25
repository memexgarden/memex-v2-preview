/**
 * The database, Storage and all Logic are real. Outside services are doubles
 * that give recorded answers.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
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
import videoCapture from "../../youtube/testing/youtube-video-info-DIa0MYJzM5I-response.json";
import { mapSharedContentIdDeterministic } from "../utils/save-content-entity-shared";
import { saveContentEntity } from "./save-content-entity-logic";

const openQdrant = testQdrantHttp((config) => new QdrantSearchStorage(config));
let database: Awaited<ReturnType<typeof openIsolatedDatabase>>;

beforeAll(async () => {
  database = await openIsolatedDatabase();
}, 60_000);

afterEach(() => database.query("truncate public.content_entities cascade", []));

afterAll(() => database?.close());

const urls = {
  twitterProfile: "https://x.com/",
  instagramProfile: "https://www.instagram.com/",
  youtube: "https://www.youtube.com/watch?v=",
  youtubeShorts: "https://www.youtube.com/shorts/",
};
type ContentType = keyof typeof urls;

const readJson = (path: string) =>
  JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const xProfile = JSON.parse(
  readJson("../../twitter/testing/captures/x-api-user-NASA.json").outcome.body,
).data;
const { owner } = readJson(
  "../../../../../common/src/features/testing/instagram-profile-bryanjohnson_.derived-fixture.json",
);

/**
 * No two recorded profiles have the same name on X and Instagram. The recorded
 * Instagram profile keeps its own data and gets only the name of the X profile,
 * because these tests need two profiles with one name.
 */
const sharedName: string = xProfile.username.toLowerCase();
const instagramProfile = { ...owner, username: sharedName };

const xMetadata = {
  author_name: xProfile.name,
  description: xProfile.description,
  media: [{ type: "avatar", original_url: xProfile.profile_image_url }],
};
const instagramMetadata = {
  author_name: instagramProfile.full_name,
  description: instagramProfile.biography,
  media: [{ type: "avatar", original_url: instagramProfile.profile_picture }],
};
const videoMetadata = {
  title: videoCapture.title,
  author_name: videoCapture.channelTitle,
  description: videoCapture.description,
};
const recorded = {
  twitterProfile: xMetadata,
  instagramProfile: instagramMetadata,
  youtube: videoMetadata,
  // No Short is recorded with its metadata. Only the type differs here.
  youtubeShorts: videoMetadata,
};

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
      { ...recorded[type], url: urls[type] + name, author_handle: name },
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
      ...createTestBackendServices({
        db,
        overrides: {
          twitter: {
            fetchPublicXUserProfileByUsername: async () => ({
              id: xProfile.id,
              name: xProfile.name,
              username: xProfile.username,
              description: xProfile.description,
              profileImageUrl: xProfile.profile_image_url,
            }),
          },
          instagram: {
            fetchProfile: async () => ({ result: instagramProfile }),
          },
        },
      }),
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
  { type: "twitterProfile", other: "instagramProfile" },
  { type: "instagramProfile", other: "twitterProfile" },
] as const;

test.each(cases)(
  "saves the $type when only the $other with this name is stored",
  async ({ type, other }) => {
    await store(other, sharedName);

    const { entity, library } = await save(type, sharedName);

    expect(entity).toMatchObject({
      type,
      external_id: sharedName,
      url: urls[type] + sharedName,
    });
    expect(library).toEqual([
      { id: entity.id, type, name: recorded[type].author_name },
    ]);
  },
);

test.each(cases)(
  "saves the stored $type when the $other with this name is stored too",
  async ({ type, other }) => {
    await store(other, sharedName);
    const id = await store(type, sharedName);

    const { entity, library } = await save(type, sharedName);

    expect(entity).toMatchObject({ type, contentEntityId: id });
    expect(library).toEqual([{ id, type, name: recorded[type].author_name }]);
  },
);

test("a save of a video still uses its stored Short", async () => {
  const id = await store("youtubeShorts", videoCapture.id);

  const { library } = await save("youtube", videoCapture.id);

  expect(library).toEqual([
    { id, type: "youtubeShorts", name: videoCapture.channelTitle },
  ]);
});
