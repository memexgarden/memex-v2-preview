/** The retry of the library save after a mention, on the isolated backend. */
import { Effect } from "effect";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { createTestBackend, type TestBackend } from "../../core/tests/api";
import { QdrantChunkIndexingLogicPlugin } from "../../search/logic/qdrant-chunk-indexing-logic-plugin";
import { createTestTwitterBot } from "./test-twitter-bot-backend";
import { attachTargetTweetContentEntityToUserWithRetry } from "./twitter-mention-library-entries";

let backend: TestBackend;

beforeAll(async () => {
  backend = await createTestBackend();
});

afterEach(() => {
  vi.useRealTimers();
});

afterAll(() => backend.close());

/** `onSave` runs before each save and can fail it. */
async function createAttachment(onSave: (attempt: number) => void) {
  const user = await backend.createUser();
  const { rows } = await backend.db.query<{ id: string }>(
    `insert into public.content_entities (type, external_id, metadata)
     values ('twitter', $1, '{}') returning id`,
    [crypto.randomUUID()],
  );
  const contentId = rows[0]!.id;
  let saves = 0;
  const { services, storage } = createTestTwitterBot({
    stack: backend.stack,
    fetch: async (input, init) => {
      const request = new Request(input, init);
      if (request.url.endsWith("/rpc/memex_save_user_library_entry")) {
        saves += 1;
        onSave(saves);
      }
      return fetch(request);
    },
  });
  const indexing = new QdrantChunkIndexingLogicPlugin({
    storage,
    services: {},
  });
  return {
    attach: (signal?: AbortSignal) =>
      Effect.runPromise(
        attachTargetTweetContentEntityToUserWithRetry({
          deps: {
            storage,
            services,
            syncSearchContentUserIds: (id) =>
              indexing.syncSearchContentUserIds({ contentId: id }),
          },
          userId: user.id,
          contentEntityId: contentId,
        }),
        { signal },
      ),
    saves: () => saves,
    readLibrary: async () => {
      const library = await backend.db.query<{ id: string }>(
        `select id from public.user_content_entities
          where user_id = $1 and content_id = $2`,
        [user.id, contentId],
      );
      return library.rows;
    },
  };
}

it("saves the library entry again after a failed save", async () => {
  const attachment = await createAttachment((attempt) => {
    if (attempt === 1) throw new TypeError("fetch failed");
  });

  const { libraryId } = await attachment.attach();

  expect(attachment.saves()).toBe(2);
  expect(await attachment.readLibrary()).toEqual([{ id: libraryId }]);
});

it("stops the retries after 15 seconds", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const attachment = await createAttachment((attempt) => {
    if (attempt === 2) vi.setSystemTime(Date.now() + 15_000);
    throw new TypeError("fetch failed");
  });

  await expect(attachment.attach()).rejects.toThrow(
    "Failed to attach target tweet content entity to user",
  );

  expect(attachment.saves()).toBe(2);
  expect(await attachment.readLibrary()).toEqual([]);
});

it("starts no later save when its caller stops", async () => {
  const caller = new AbortController();
  const attachment = await createAttachment(() => {
    caller.abort();
    throw new TypeError("fetch failed");
  });

  await expect(attachment.attach(caller.signal)).rejects.toThrow();
  await new Promise((resolve) => setTimeout(resolve, 300));

  expect(attachment.saves()).toBe(1);
  expect(await attachment.readLibrary()).toEqual([]);
});
