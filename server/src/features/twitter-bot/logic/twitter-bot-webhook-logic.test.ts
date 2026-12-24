import { Effect } from "effect";
import { expect, it } from "vitest";
import { TestBackendSentryService } from "../../error-handling/services/test-backend-sentry-service";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { TwitterBotWebhookLogic } from "./twitter-bot-webhook-logic";

type WebhookDeps = ConstructorParameters<typeof TwitterBotWebhookLogic>[0];

function createWebhook(
  options: {
    failDispatch?: boolean;
    storedReceipt?: Record<string, unknown>;
  } = {},
) {
  const updated: unknown[] = [];
  const received: unknown[] = [];
  const failed: unknown[] = [];
  const dispatched: unknown[] = [];
  const logs: string[] = [];
  const backgroundTasks: Promise<unknown>[] = [];
  const backendSentry = new TestBackendSentryService();
  const logic = new TwitterBotWebhookLogic({
    storage: {
      twitterBot: {
        loadMentionReceipt: () => Effect.succeed(options.storedReceipt ?? null),
        updateMentionReceipt: (id: string, updates: unknown) =>
          Effect.sync(() => updated.push({ id, updates })),
        upsertMentionReceipt: (input: { tweet_id: string }) =>
          Effect.sync(() => received.push(input.tweet_id)),
        markMentionDispatchFailed: (tweetId: string, reason: string) =>
          Effect.sync(() => failed.push({ tweetId, reason })),
      },
    } as unknown as WebhookDeps["storage"],
    services: {
      backendSentry,
      twitter: {
        fetchTweet: async (tweetId: string) => {
          if (tweetId === "unknown-author") throw new Error("X is down");
          return { handle: "found" };
        },
      },
      cloudFunctions: {
        callInternal: async ({ data }: { data: { tweetId: string } }) => {
          if (options.failDispatch) throw new Error("worker is down");
          dispatched.push(data.tweetId);
        },
      },
      logger: {
        debug: () => {},
        error: (message: string) => logs.push(message),
      },
    } as unknown as WebhookDeps["services"],
    backgroundTask: { waitUntil: (task) => backgroundTasks.push(task) },
    parseTweetPayload: (payload) => ({
      author_handle: (payload as { handle: string }).handle,
    }),
    config: {
      botHandle: "memexbot",
      botUserId: null,
      workerToken: "token",
      debugWebhook: false,
    },
  });
  return {
    receive: async (...tweetIds: string[]) => {
      const result = await runBoundaryEffect(
        logic.execute({
          payload: {
            data: tweetIds.map((id) => ({
              id,
              text: "@memexbot summary",
              author_id: `author-${id}`,
            })),
          },
          webhookStartedAt: 1,
        }),
      );
      await Promise.all(backgroundTasks);
      return result;
    },
    received,
    updated,
    failed,
    dispatched,
    logs,
    reports: backendSentry.reports,
  };
}

it("reports a mention whose author X cannot give, and accepts the others", async () => {
  const webhook = createWebhook();

  expect(await webhook.receive("unknown-author", "2")).toEqual({
    ok: true,
    processedMentions: 1,
  });

  expect(webhook.received).toEqual(["2"]);
  expect(webhook.dispatched).toEqual(["2"]);
  expect(webhook.reports).toEqual([
    {
      error: new Error("X is down"),
      options: {
        context: "twitter-bot:webhook:resolve-mention-author",
        extras: { tweetId: "unknown-author" },
      },
    },
  ]);
});

it("accepts the mention and marks it failed when its dispatch fails", async () => {
  const webhook = createWebhook({ failDispatch: true });

  expect(await webhook.receive("3")).toEqual({
    ok: true,
    processedMentions: 1,
  });

  expect(webhook.failed).toEqual([{ tweetId: "3", reason: "worker is down" }]);
  expect(webhook.reports.map(({ options }) => options.context)).toEqual([
    "twitter-bot:webhook:schedule-process-twitter-mention",
  ]);
  expect(webhook.logs).toEqual([
    "Error triggering process-twitter-mention from twitter-bot-webhook",
  ]);
});

it("adds only the missing values to a stored mention", async () => {
  const webhook = createWebhook({
    storedReceipt: {
      id: "row-1",
      mention_text: " ",
      in_reply_to_tweet_id: "600",
      twitter_user_id: "stored-author",
      twitter_handle: null,
    },
  });

  await webhook.receive("4");

  expect(webhook.received).toEqual([]);
  expect(webhook.updated).toEqual([
    {
      id: "row-1",
      updates: { mention_text: "@memexbot summary", twitter_handle: "found" },
    },
  ]);
});
