/**
 * First mentions of the X bot on the isolated backend. X, the model, a failed
 * sign-up and error reports are test doubles. The post and its transcript are
 * captured answers.
 */
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { mapSharedContentIdDeterministic } from "@app/common/features/core/utils/content/content-id-policy";
import { afterAll, beforeAll, expect, it, onTestFinished } from "vitest";
import { createTestBackend, type TestBackend } from "../../core/tests/api";
import { startTestFunctionRuntime } from "../../core/tests/test-function-runtime";
import { TestOpenRouterService } from "../../core/tests/test-open-router-service";
import { TestTwitterBotService } from "../../core/tests/test-twitter-services";
import { TestBackendSentryService } from "../../error-handling/services/test-backend-sentry-service";
import { loadTweetVideoTranscriptFixture } from "../../twitter/testing/fixtures";
import { mapTranscriptSegments } from "../../twitter/utils/enrich-tweet-videos-with-transcripts";
import { parseTweetPayload } from "../../twitter/utils/parse-tweet-payload";
import { TestXSignInAuthService } from "../services/test-x-sign-in-auth-service";
import {
  createTestTwitterBot,
  createXAccount,
  deleteXBotAccounts,
  readXBotAccounts,
} from "../utils/test-twitter-bot-backend";

const video = loadTweetVideoTranscriptFixture();
const authorIds: string[] = [];
const mentionIds: string[] = [];
const contentExternalIds: string[] = [];
let backend: TestBackend;

beforeAll(async () => {
  backend = await createTestBackend();
});

afterAll(async () => {
  await backend.db.query(
    "delete from public.twitter_bot_mentions where tweet_id = any($1)",
    [mentionIds],
  );
  await deleteXBotAccounts(backend, authorIds);
  await backend.db.query(
    "delete from public.content_entities where external_id = any($1)",
    [contentExternalIds],
  );
  await backend.close();
});

function createMentionId() {
  const { id } = createXAccount();
  mentionIds.push(id);
  return id;
}

async function readMention(tweetId: string) {
  const { rows } = await backend.db.query(
    "select * from public.twitter_bot_mentions where tweet_id = $1",
    [tweetId],
  );
  return rows[0];
}

/**
 * Stores the captured video post with its transcript, under its own ID. With
 * `videoCount` it has the video more than once, so its transcript is a thread.
 * Its author is indexed, because the indexing of a post waits up to 15 seconds
 * for an author that is not.
 */
async function storeVideoPost(videoCount = 1) {
  const { id: tweetId, handle: author_handle } = createXAccount();
  contentExternalIds.push(tweetId, author_handle);
  const post = {
    ...parseTweetPayload(video.tweetPayload, video.tweetId),
    author_handle,
  };
  const transcript = mapTranscriptSegments(video.transcriptionResponse);
  const id = await mapSharedContentIdDeterministic({
    type: "twitter",
    externalId: tweetId,
  });
  const { storage } = createTestTwitterBot(backend);
  const metadata = await storage.contentBodies.offloadMetadataBodies(id, {
    ...post,
    media: post.media
      ?.map((entry) =>
        entry.type === "video" ? { ...entry, transcript } : entry,
      )
      .flatMap((entry) =>
        Array<typeof entry>(entry.type === "video" ? videoCount : 1).fill(
          entry,
        ),
      ),
  });
  await backend.db.query(
    `insert into public.content_entities
       (id, type, external_id, metadata, lifecycle_status)
     values ($1, 'twitter', $2, $3, 'enrichment-done'),
            ($4, 'twitterProfile', $5, $6, 'indexing-done')`,
    [
      id,
      tweetId,
      metadata,
      await mapSharedContentIdDeterministic({
        type: "twitterProfile",
        externalId: author_handle,
      }),
      author_handle,
      { author_handle, author_name: post.author_name },
    ],
  );
  return tweetId;
}

/** The first mention of an X user, as a reply to a stored video post. */
async function processFirstMention(
  options: {
    text?: string;
    failAccount?: boolean;
    videoCount?: number;
    onPost?: (tweetId: string, postNumber: number) => Promise<void> | void;
  } = {},
) {
  const author = createXAccount();
  authorIds.push(author.id);
  const tweetId = createMentionId();
  await backend.db.query(
    `insert into public.twitter_bot_mentions
       (tweet_id, mention_text, in_reply_to_tweet_id, twitter_user_id,
        twitter_handle, status)
     values ($1, $2, $3, $4, $5, 'received')`,
    [
      tweetId,
      options.text ?? "@memexgarden transcript",
      await storeVideoPost(options.videoCount),
      author.id,
      author.handle,
    ],
  );
  const posts: string[] = [];
  const createdIds: string[] = [];
  const logger = new MemoryLoggerService();
  const backendSentry = new TestBackendSentryService();
  const runtime = await startTestFunctionRuntime(backend.stack, {
    backendSentry,
    logger,
    authAdmin: new TestXSignInAuthService({
      stack: backend.stack,
      xAccount: author,
      fetch: async (input, init) =>
        options.failAccount && init?.method === "POST"
          ? new Response("sign-up is down", { status: 500 })
          : fetch(input, init),
    }),
    twitterBot: new TestTwitterBotService({
      createPost: async ({ text }) => {
        await options.onPost?.(tweetId, posts.length + 1);
        posts.push(text);
        const { id } = createXAccount();
        createdIds.push(id);
        return { id };
      },
    }),
    openRouter: new TestOpenRouterService({
      chatResponse: () => {
        throw new Error("model unavailable");
      },
    }),
  });
  onTestFinished(() => runtime.close());
  const processMention = async () => {
    const response = await fetch(
      `${runtime.functionsUrl}/process-twitter-mention`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...runtime.workerHeaders,
        },
        body: JSON.stringify({ tweetId }),
      },
    );
    expect(response.status).toBe(200);
    await runtime.waitForBackgroundTasks();
    return readMention(tweetId);
  };
  await processMention();
  return {
    posts,
    createdIds,
    processMention,
    contexts: backendSentry.reports
      .map(({ options: { context } }) => context)
      .sort(),
    mention: await readMention(tweetId),
    accounts: await readXBotAccounts(backend, author.id),
  };
}

it("keeps the reply and reports once when the account of a first mention fails", async () => {
  const { posts, contexts, mention, accounts } = await processFirstMention({
    failAccount: true,
  });

  expect(posts[0]).toContain(video.transcriptSearchPhrase);
  expect(mention).toMatchObject({ status: "replied", user_id: null });
  expect(contexts).toEqual(["twitter-bot:post-reply-finalization"]);
  expect(accounts).toEqual([]);
});

it("reports the failed account of a first mention also when the reply fails", async () => {
  const { contexts, mention } = await processFirstMention({
    failAccount: true,
    onPost: () => {
      throw new Error("X rejected the post");
    },
  });

  expect(mention).toMatchObject({ status: "failed", user_id: null });
  expect(contexts).toEqual([
    "twitter-bot:post-reply-finalization",
    "twitter-bot:process-mention",
  ]);
});

it("posts the source transcript and reports once when the translation fails", async () => {
  const { posts, contexts, mention } = await processFirstMention({
    text: "@memexgarden transcript in german",
  });

  expect(posts[0]).toContain(video.transcriptSearchPhrase);
  expect(mention).toMatchObject({ status: "replied" });
  expect(contexts).toEqual(["twitter-bot:translate-transcript"]);
});

it("writes the row of a first mention again when it is gone after the reply", async () => {
  const { posts, mention, accounts } = await processFirstMention({
    onPost: async (tweetId) => {
      await backend.db.query(
        "delete from public.twitter_bot_mentions where tweet_id = $1",
        [tweetId],
      );
    },
  });

  expect(posts.length).toBeGreaterThan(0);
  expect(mention).toMatchObject({
    status: "replied",
    intent: "transcript",
    user_id: accounts[0]!.id,
  });
  expect(mention.reply_thread_tweet_ids).toHaveLength(posts.length);
});

const processRefusedThread = () =>
  processFirstMention({
    videoCount: 12,
    onPost: (_tweetId, postNumber) => {
      if (postNumber === 3) throw new Error("X rejected the post");
    },
  });

it("keeps the IDs of the posted replies when X refuses a later one", async () => {
  const { createdIds, contexts, mention, posts, processMention } =
    await processRefusedThread();

  expect(createdIds).toHaveLength(2);
  expect(mention).toMatchObject({
    status: "failed",
    intent: "transcript",
    reply_thread_tweet_ids: createdIds,
  });
  expect(contexts).toEqual(["twitter-bot:process-mention"]);

  expect(await processMention()).toMatchObject({ status: "failed" });
  expect(posts).toHaveLength(2);
});

it("does not post a reply again after a run that ended in the thread", async () => {
  const { createdIds, mention, posts, processMention } =
    await processRefusedThread();
  // The row that a run leaves when its process ends, one hour later. An update
  // would set `updated_at` to now, so the row is written again.
  await backend.db.query(
    "delete from public.twitter_bot_mentions where id = $1",
    [mention.id],
  );
  await backend.db.query(
    `insert into public.twitter_bot_mentions
     select * from jsonb_populate_record(null::public.twitter_bot_mentions, $1)`,
    [
      {
        ...mention,
        status: "processing",
        failure_reason: null,
        updated_at: new Date(Date.now() - 3_600_000),
      },
    ],
  );

  expect(createdIds).toHaveLength(2);
  expect(await processMention()).toMatchObject({
    status: "failed",
    failure_reason: "The bot stopped while it posted its reply",
    reply_thread_tweet_ids: createdIds,
  });
  expect(posts).toHaveLength(2);
});

it("reports a command that the model could not read", async () => {
  const { posts, contexts, mention } = await processFirstMention({
    text: "@memexgarden what does this person say?",
  });

  expect(posts).toEqual([]);
  expect(mention).toMatchObject({
    status: "failed",
    failure_reason: "The command model failed",
  });
  expect(contexts).toEqual(["twitter-bot:process-mention"]);
});
