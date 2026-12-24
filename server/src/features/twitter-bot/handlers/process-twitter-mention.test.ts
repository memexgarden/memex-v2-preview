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
const postIds: string[] = [];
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
    [postIds],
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

/** Stores the captured video post with its transcript, under its own ID. */
async function storeVideoPost() {
  const { id: tweetId } = createXAccount();
  postIds.push(tweetId);
  const post = parseTweetPayload(video.tweetPayload, video.tweetId);
  const transcript = mapTranscriptSegments(video.transcriptionResponse);
  const id = await mapSharedContentIdDeterministic({
    type: "twitter",
    externalId: tweetId,
  });
  const { storage } = createTestTwitterBot(backend);
  const metadata = await storage.contentBodies.offloadMetadataBodies(id, {
    ...post,
    media: post.media?.map((entry) =>
      entry.type === "video" ? { ...entry, transcript } : entry,
    ),
  });
  await backend.db.query(
    `insert into public.content_entities
       (id, type, external_id, metadata, lifecycle_status)
     values ($1, 'twitter', $2, $3, 'enrichment-done')`,
    [id, tweetId, metadata],
  );
  return tweetId;
}

/** The first mention of an X user, as a reply to a stored video post. */
async function processFirstMention(
  options: {
    text?: string;
    failAccount?: boolean;
    onPost?: (tweetId: string) => Promise<void> | void;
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
      await storeVideoPost(),
      author.id,
      author.handle,
    ],
  );
  const posts: string[] = [];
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
        await options.onPost?.(tweetId);
        posts.push(text);
        return { id: createXAccount().id };
      },
    }),
    openRouter: new TestOpenRouterService({
      chatResponse: () => {
        throw new Error("model unavailable");
      },
    }),
  });
  onTestFinished(() => runtime.close());
  const response = await fetch(
    `${runtime.functionsUrl}/process-twitter-mention`,
    {
      method: "POST",
      headers: { "content-type": "application/json", ...runtime.workerHeaders },
      body: JSON.stringify({ tweetId }),
    },
  );
  expect(response.status).toBe(200);
  await runtime.waitForBackgroundTasks();
  return {
    posts,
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
