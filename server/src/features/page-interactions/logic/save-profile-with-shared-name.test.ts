/**
 * The database, Storage and all Logic are real. Outside services are doubles
 * that give recorded answers.
 *
 * Recordings, all used without a change:
 * - NASA: an answer of the X API (twitter/testing/captures)
 * - oli_tools: an answer of X (twitter/testing/preview-seeds)
 * - bryanjohnson_ and chrisrburk: Instagram profiles (common testing fixtures)
 * - DIa0MYJzM5I: an answer of YouTube (youtube/testing)
 *
 * No recorded X profile has the name of a recorded Instagram profile. The
 * profile of the other service is therefore stored under the name of the
 * profile that the test saves. Only this lookup key, `external_id`, is shared.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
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
import videoCapture from "../../youtube/testing/youtube-video-info-DIa0MYJzM5I-response.json";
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

const readJson = (path: string) =>
  JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const readInstagramProfile = (name: string) =>
  readJson(
    `../../../../../common/src/features/testing/instagram-profile-${name}.derived-fixture.json`,
  ).owner;

const nasaAnswer = JSON.parse(
  readJson("../../twitter/testing/captures/x-api-user-NASA.json").outcome.body,
).data;
const oliToolsAnswer = readJson(
  "../../twitter/testing/preview-seeds/oli_tools/profile.json",
).result.data.user.result;
const bryanJohnsonAnswer = readInstagramProfile("bryanjohnson_");
const chrisBurkAnswer = readInstagramProfile("chrisrburk");

type Recording = {
  type: ContentType;
  name: string;
  author: string;
  description: string;
  avatar?: string;
};

const nasa: Recording = {
  type: "twitterProfile",
  name: nasaAnswer.username.toLowerCase(),
  author: nasaAnswer.name,
  description: nasaAnswer.description,
  avatar: nasaAnswer.profile_image_url,
};
const oliTools: Recording = {
  type: "twitterProfile",
  name: oliToolsAnswer.core.screen_name,
  author: oliToolsAnswer.core.name,
  description: oliToolsAnswer.legacy.description,
  avatar: oliToolsAnswer.avatar.image_url,
};
const fromInstagram = (owner: typeof bryanJohnsonAnswer): Recording => ({
  type: "instagramProfile",
  name: owner.username,
  author: owner.full_name,
  description: owner.biography,
  avatar: owner.profile_picture,
});
const bryanJohnson = fromInstagram(bryanJohnsonAnswer);
const chrisBurk = fromInstagram(chrisBurkAnswer);
// No Short is recorded with its metadata. Only the type differs here.
const short: Recording = {
  type: "youtubeShorts",
  name: videoCapture.id,
  author: videoCapture.channelTitle,
  description: videoCapture.description,
};

/** Content that an earlier save stored completely, under the given key. */
async function store(recording: Recording, externalId: string) {
  const { type, name, author, description, avatar } = recording;
  const id = await mapSharedContentIdDeterministic({ type, externalId });
  await database.query(
    `insert into public.content_entities
       (id, type, external_id, lifecycle_status, metadata)
     values ($1, $2, $3, 'enrichment-done', $4)`,
    [
      id,
      type,
      externalId,
      {
        url: urls[type] + name,
        author_name: author,
        description,
        ...(avatar && {
          author_handle: name,
          media: [{ type: "avatar", original_url: avatar }],
        }),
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
      ...createTestBackendServices({
        db,
        overrides: {
          twitter: {
            fetchPublicXUserProfileByUsername: async () => ({
              id: nasaAnswer.id,
              name: nasaAnswer.name,
              username: nasaAnswer.username,
              description: nasaAnswer.description,
              profileImageUrl: nasaAnswer.profile_image_url,
            }),
          },
          instagram: {
            fetchProfile: async () => ({ result: bryanJohnsonAnswer }),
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

// Each test has its own key, so no test sees the rows of another one.
test.each([
  { saved: nasa, other: bryanJohnson },
  { saved: bryanJohnson, other: nasa },
])(
  "saves the $saved.type when only the $other.type has this key",
  async ({ saved, other }) => {
    await store(other, saved.name);

    const { entity, library } = await save(saved.type, saved.name);

    expect(entity).toMatchObject({
      type: saved.type,
      external_id: saved.name,
      url: urls[saved.type] + saved.name,
    });
    expect(library).toEqual([
      { id: entity.id, type: saved.type, name: saved.author },
    ]);
  },
);

test.each([
  { saved: oliTools, other: chrisBurk },
  { saved: chrisBurk, other: oliTools },
])(
  "saves the stored $saved.type when the $other.type has this key too",
  async ({ saved, other }) => {
    await store(other, saved.name);
    const id = await store(saved, saved.name);

    const { entity, library } = await save(saved.type, saved.name);

    expect(entity).toMatchObject({ type: saved.type, contentEntityId: id });
    expect(library).toEqual([{ id, type: saved.type, name: saved.author }]);
  },
);

test("a save of a video still uses its stored Short", async () => {
  const id = await store(short, short.name);

  const { library } = await save("youtube", short.name);

  expect(library).toEqual([{ id, type: short.type, name: short.author }]);
});
