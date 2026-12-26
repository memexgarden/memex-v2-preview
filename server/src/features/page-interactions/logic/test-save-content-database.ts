/** An isolated database for the saves of one test file, and direct reads of its rows. */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach } from "vitest";
import { CONTENT_BODIES_STORAGE_BUCKET } from "@app/common/features/content-bodies/types";
import { openIsolatedDatabase } from "../../core/tests/isolated-database";
import {
  createTestSaveContentBackend,
  type TestSaveContentBackendOptions,
} from "./test-save-content-backend";

/**
 * An X post with a short ID. The isolated database rounds a number above 2^53
 * in a filter, so it does not find the ID of a newer post.
 */
export const X_POST = {
  type: "twitter",
  external_id: "1254848053",
  url: "https://x.com/NASA/status/1254848053",
};

type StoredContent = {
  id: string;
  type: string;
  external_id: string | null;
  user_id: string | null;
  metadata: Record<string, unknown>;
};

/** Each test starts without content and with a new user. */
export function useSaveContentDatabase() {
  let database: Awaited<ReturnType<typeof openIsolatedDatabase>>;
  let userId: string;
  let addedContentCount = 0;

  beforeAll(async () => {
    database = await openIsolatedDatabase();
  }, 60_000);
  beforeEach(async () => {
    await database.query("delete from public.content_entities", []);
    await database.query("delete from storage.objects", []);
    userId = await database.createUser();
  });
  afterAll(() => database?.close());

  const query = <Row>(sql: string, values: unknown[] = []) =>
    database.query<Row>(sql, values);

  return {
    query,
    createUser: () => database.createUser(),
    get userId() {
      return userId;
    },
    createBackend: (
      options: Omit<TestSaveContentBackendOptions, "database"> = {},
    ) => createTestSaveContentBackend({ userId, ...options, database }),

    /**
     * Stores content as an earlier save did. Each row is one second newer than
     * the row before it. The clock of the database counts in milliseconds, so
     * two rows can get the same time, and then their random IDs set the order.
     */
    async addContent({
      id = randomUUID(),
      type,
      externalId = null,
      owner = null,
      status = null,
      metadata = {},
      inLibrary = false,
    }: {
      id?: string;
      type: string;
      externalId?: string | null;
      owner?: string | null;
      status?: string | null;
      metadata?: object;
      inLibrary?: boolean;
    }): Promise<string> {
      await query(
        `insert into public.content_entities
           (id, type, external_id, user_id, lifecycle_status, metadata,
            created_at)
         values ($1, $2, $3, $4, $5, $6,
           timestamptz '2026-01-01 00:00:00Z' + $7 * interval '1 second')`,
        [id, type, externalId, owner, status, metadata, ++addedContentCount],
      );
      if (inLibrary) {
        await query(
          `insert into public.user_content_entities (id, user_id, content_id)
           values ($1, $2, $3)`,
          [randomUUID(), userId, id],
        );
      }
      return id;
    },

    /** Adds a tag with a rule, so the save of this user starts the tagging. */
    async addTagRule() {
      const tagId = randomUUID();
      await query(
        `insert into public.user_tags (id, user_id, type, name)
         values ($1, $2, 'tag', 'bread')`,
        [tagId, userId],
      );
      await query(
        `insert into public.user_auto_tagging_rules
           (user_id, tag_id, add_tag_ids, ai_prompt, enabled)
         values ($1, $2::uuid, array[$2::uuid], 'Pages about bread', true)`,
        [userId, tagId],
      );
    },

    readContent: () =>
      query<StoredContent>(
        `select id, type, external_id, user_id, metadata
           from public.content_entities order by created_at, id`,
      ),
    /** The stored page text and transcripts, by the content that they belong to. */
    async readFiles() {
      const files = await query<{ name: string }>(
        `select name from storage.objects
          where bucket_id = $1 order by name`,
        [CONTENT_BODIES_STORAGE_BUCKET],
      );
      return Promise.all(
        files.map(async ({ name: path }) => {
          const { data, error } = await database.objects.objectStorage.download(
            { bucket: CONTENT_BODIES_STORAGE_BUCKET, path },
          );
          if (error) throw error;
          return { path, text: await data.text() };
        }),
      );
    },
    readLibrary: () =>
      query<{ id: string; content_id: string }>(
        `select id, content_id from public.user_content_entities
          where user_id = $1 order by created_at, id`,
        [userId],
      ),
  };
}
