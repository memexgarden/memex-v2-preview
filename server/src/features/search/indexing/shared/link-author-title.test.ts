import { expect, it, onTestFinished } from "vitest";
import { createTestBackend } from "../../../core/tests/api";
import {
  loadRedditVideoFixture,
  loadSubredditFixture,
} from "../../../reddit/testing/fixtures";
import { mapReddit3PostToEntity } from "../../../reddit/utils/reddit-post-mapping";
import { mapSubredditAboutToEntity } from "../../../reddit/utils/subreddit-mapping";
import {
  SEARCH_CHUNK_STRATEGY_KEY,
  SEARCH_CHUNK_STRATEGY_VERSION,
} from "../../types";
import { mapContentSearchChunkIdDeterministic } from "../../utils/search-chunk-ids";

it("keeps one title anchor when a community and its post are indexed at the same time", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const user = await backend.createUser();
  const subredditName = `PKMS-${user.id}`;

  const addContent = async (
    type: string,
    externalId: string,
    metadata: object,
  ) => {
    const { rows } = await backend.db.query<{ id: string }>(
      `insert into public.content_entities (type, external_id, user_id, metadata)
       values ($1, $2, $3, $4::jsonb) returning id`,
      [type, externalId, user.id, JSON.stringify(metadata)],
    );
    return rows[0]!.id;
  };
  const subreddit = mapSubredditAboutToEntity(loadSubredditFixture().rawBody);
  const subredditId = await addContent(
    "subreddit",
    `subreddit:${subredditName.toLowerCase()}`,
    subreddit,
  );
  const postId = await addContent("reddit", `post-${user.id}`, {
    ...mapReddit3PostToEntity(loadRedditVideoFixture().rawBody),
    subreddit_name: subredditName,
  });
  const titleChunkId = await mapContentSearchChunkIdDeterministic({
    contentEntityId: subredditId,
    strategyKey: SEARCH_CHUNK_STRATEGY_KEY,
    strategyVersion: SEARCH_CHUNK_STRATEGY_VERSION,
    chunkKind: "title",
    ordinal: 0,
  });

  // An unfinished anchor of the title chunk stops the community after it stored
  // the chunk and before it adds its own anchor. The post then waits for it.
  const blocker = await backend.db.connect();
  const indexing: ReturnType<typeof backend.callFunction>[] = [];
  try {
    await blocker.query("begin");
    // The chunk of this anchor does not exist yet.
    await blocker.query("set local session_replication_role = replica");
    await blocker.query(
      `insert into public.content_search_chunk_anchors
         (search_chunk_id, selector_content_entity_id, role)
       values ($1, gen_random_uuid(), 'primary')`,
      [titleChunkId],
    );
    const { rows } = await blocker.query<{ pid: number }>(
      "select pg_backend_pid() as pid",
    );
    for (const id of [subredditId, postId]) {
      indexing.push(
        backend.callFunction("index-content", {
          as: user,
          body: { content_entity_id: id },
        }),
      );
      await backend.waitFor(
        async () => {
          const waiting = await backend.db.query(
            `with recursive waiting(pid) as (
               select $1::int
               union
               select activity.pid
                 from pg_stat_activity activity
                 join waiting on waiting.pid = any(pg_blocking_pids(activity.pid))
             )
             select pid from waiting where pid <> $1`,
            [rows[0]!.pid],
          );
          return waiting.rows.length === indexing.length;
        },
        {
          description: `${indexing.length} waiting writers of the title chunk`,
        },
      );
    }
  } finally {
    await blocker.query("rollback");
    blocker.release();
    await Promise.allSettled(indexing);
  }

  const answers = await Promise.all(indexing);
  expect(answers.map(({ status, body }) => ({ status, body }))).toEqual(
    answers.map(() => ({
      status: 200,
      body: expect.objectContaining({ success: true }),
    })),
  );
  const { rows: anchors } = await backend.db.query(
    `select anchor.role, selector.metadata->>'quote' as quote,
            array(select link.target_id
                    from public.content_entities_relationships link
                   where link.source_id = selector.id
                   order by link.target_id) as linked
       from public.content_search_chunk_anchors anchor
       join public.content_entities selector
         on selector.id = anchor.selector_content_entity_id
      where anchor.search_chunk_id = $1`,
    [titleChunkId],
  );
  expect(anchors).toEqual([
    {
      role: "primary",
      quote: "PKMS",
      linked: [subredditId, postId].sort(),
    },
  ]);
});
