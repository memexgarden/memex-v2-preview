/**
 * Mentions that X delivers, on the isolated backend. X, the call of the next
 * function and error reports are test doubles.
 */
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { Effect } from "effect";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createTestBackend, type TestBackend } from "../../core/tests/api";
import { TestTwitterService } from "../../core/tests/test-twitter-services";
import { TWEET_FIXTURE_ID } from "../../twitter/testing/fixtures";
import { parseTweetPayload } from "../../twitter/utils/parse-tweet-payload";
import {
  createTestTwitterBot,
  createXAccount,
} from "../utils/test-twitter-bot-backend";
import { TwitterBotWebhookLogic } from "./twitter-bot-webhook-logic";

const mentionIds: string[] = [];
let backend: TestBackend;

beforeAll(async () => {
  backend = await createTestBackend();
});

afterAll(async () => {
  await backend.db.query(
    "delete from public.twitter_bot_mentions where tweet_id = any($1)",
    [mentionIds],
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

/** The webhook has no author, so the bot reads each one from the post on X. */
async function receive(
  tweetIds: string[],
  options: { withoutAuthor?: string; failDispatch?: boolean } = {},
) {
  const dispatched: unknown[] = [];
  const backgroundTasks: Promise<unknown>[] = [];
  const x = new TestTwitterService();
  const { reports, services, storage } = createTestTwitterBot(backend);
  const logic = new TwitterBotWebhookLogic({
    storage,
    services: {
      ...services,
      logger: new MemoryLoggerService(),
      twitter: new TestTwitterService({
        fetchTweet: async (tweetId) => {
          if (tweetId === options.withoutAuthor) throw new Error("X is down");
          return Effect.runPromise(x.fetchTweet(TWEET_FIXTURE_ID));
        },
      }),
      cloudFunctions: {
        invoke: () => Effect.die("Unexpected function call"),
        callInternal: ({ functionName, data }) =>
          options.failDispatch
            ? Effect.fail(new Error("worker is down"))
            : Effect.sync(() => dispatched.push({ functionName, data })),
      },
    },
    backgroundTask: { waitUntil: (task) => backgroundTasks.push(task) },
    parseTweetPayload,
    config: {
      botHandle: "memexgarden",
      botUserId: null,
      workerToken: "token",
      debugWebhook: false,
    },
  });
  const result = await Effect.runPromise(
    logic.execute({
      payload: {
        data: tweetIds.map((id) => ({
          id,
          text: "@memexgarden summary",
          author_id: "42",
        })),
      },
      webhookStartedAt: 1,
    }),
  );
  await Promise.all(backgroundTasks);
  return { result, dispatched, reports };
}

it("reports a mention whose author X cannot give, and accepts the others", async () => {
  const [lost, accepted] = [createMentionId(), createMentionId()];

  const { result, dispatched, reports } = await receive([lost, accepted], {
    withoutAuthor: lost,
  });

  expect(result).toEqual({ ok: true, processedMentions: 1 });
  expect(dispatched).toEqual([
    {
      functionName: "process-twitter-mention",
      data: expect.objectContaining({ tweetId: accepted }),
    },
  ]);
  expect(await readMention(lost)).toBeUndefined();
  expect(await readMention(accepted)).toMatchObject({
    status: "received",
    mention_text: "@memexgarden summary",
    twitter_user_id: "42",
    twitter_handle: "signulll",
  });
  expect(reports).toEqual([
    {
      error: new Error("X is down"),
      options: {
        context: "twitter-bot:webhook:resolve-mention-author",
        extras: { tweetId: lost },
      },
    },
  ]);
});

it("accepts the mention and marks it failed when its dispatch fails", async () => {
  const tweetId = createMentionId();

  const { result, reports } = await receive([tweetId], { failDispatch: true });

  expect(result).toEqual({ ok: true, processedMentions: 1 });
  expect(await readMention(tweetId)).toMatchObject({
    status: "failed",
    failure_reason: "worker is down",
  });
  expect(reports.map(({ options }) => options.context)).toEqual([
    "twitter-bot:webhook:schedule-process-twitter-mention",
  ]);
});

it("adds only the missing values to a stored mention", async () => {
  const tweetId = createMentionId();
  await backend.db.query(
    `insert into public.twitter_bot_mentions
       (tweet_id, mention_text, in_reply_to_tweet_id, twitter_user_id, status)
     values ($1, ' ', $2, '7', 'received')`,
    [tweetId, TWEET_FIXTURE_ID],
  );

  await receive([tweetId]);

  expect(await readMention(tweetId)).toMatchObject({
    mention_text: "@memexgarden summary",
    in_reply_to_tweet_id: TWEET_FIXTURE_ID,
    twitter_user_id: "7",
    twitter_handle: "signulll",
  });
});
