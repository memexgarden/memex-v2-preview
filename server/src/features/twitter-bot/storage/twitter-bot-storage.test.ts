/** The stored steps of one mention, on the isolated backend. */
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { Effect } from "effect";
import { afterAll, beforeAll, expect, it } from "vitest";
import { withMemexApiRequests } from "@app/common/features/core/utils/instance/api-client-fetch";
import type { BackendDatabase } from "../../core/database/database";
import { createTestBackend, type TestBackend } from "../../core/tests/api";
import { TwitterBotStorage } from "./twitter-bot-storage";

const tweetId = `test-${randomUUID()}`;
let backend: TestBackend;
let storage: TwitterBotStorage;

beforeAll(async () => {
  backend = await createTestBackend();
  const { baseUrl, serviceRoleKey } = backend.stack;
  storage = new TwitterBotStorage({
    db: createClient<BackendDatabase>(baseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: withMemexApiRequests(fetch, [baseUrl]) },
    }),
  });
});

afterAll(async () => {
  await backend.db.query(
    "delete from public.twitter_bot_mentions where tweet_id = $1",
    [tweetId],
  );
  await backend.close();
});

it("stores a mention once and gives it to one run at a time", async () => {
  const receipt = {
    tweet_id: tweetId,
    mention_text: "@memexbot summary",
    twitter_user_id: "42",
    twitter_handle: "author",
    status: "received",
  };
  const readRows = async () => {
    const { rows } = await backend.db.query(
      "select * from public.twitter_bot_mentions where tweet_id = $1",
      [tweetId],
    );
    return rows;
  };
  const claim = () =>
    Effect.runPromise(storage.claimMentionForProcessing(tweetId));

  expect(await Effect.runPromise(storage.loadMention(tweetId))).toBeNull();
  for (const mention_text of [receipt.mention_text, "a second delivery"]) {
    await Effect.runPromise(
      storage.upsertMentionReceipt(
        { ...receipt, mention_text },
        { ignoreDuplicates: true },
      ),
    );
  }
  expect(await readRows()).toMatchObject([
    {
      ...receipt,
      reply_thread_tweet_ids: [],
    },
  ]);

  const claims = (await Promise.all([claim(), claim()])).filter(Boolean);
  expect(claims).toHaveLength(1);
  const [claimed] = claims;
  expect(claimed).toMatchObject({ status: "processing" });
  await Effect.runPromise(
    storage.markMentionDispatchFailed(tweetId, "too late"),
  );
  expect(await readRows()).toMatchObject([{ status: "processing" }]);

  const reset = (updatedAt: string) =>
    Effect.runPromise(
      storage.resetMentionForProcessing({ mentionId: claimed!.id, updatedAt }),
    );
  expect(await reset("2000-01-01T00:00:00Z")).toBeNull();
  expect(await reset(claimed!.updated_at!)).toMatchObject({
    status: "received",
  });

  await Effect.runPromise(
    storage.updateMention(claimed!.id, {
      status: "replied",
      reply_thread_tweet_ids: ["1", "2"],
    }),
  );
  expect(await readRows()).toMatchObject([
    {
      status: "replied",
      reply_thread_tweet_ids: ["1", "2"],
    },
  ]);
});

it("fails with the error of the database", async () => {
  await expect(
    Effect.runPromise(
      Effect.flip(storage.updateMention("not-a-uuid", { status: "failed" })),
    ),
  ).resolves.toMatchObject({ code: "22P02" });
});
