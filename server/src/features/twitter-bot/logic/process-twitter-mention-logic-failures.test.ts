import { mapSharedContentIdDeterministic } from "@app/common/features/core/utils/content/content-id-policy";
import { expect, it } from "vitest";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import {
  BOT_HANDLE,
  createTestMentionWorld,
  type TestMentionWorld,
} from "../utils/test-twitter-mention-world";
import { ProcessTwitterMentionLogic } from "./process-twitter-mention-logic";

const NATIVE_VIDEO_TWEET = {
  text: "Watch this",
  author_name: "Author",
  media: [
    {
      type: "video",
      original_url: "https://video.example/1.mp4",
      transcript: {
        en: [{ text: "Hello world", offset: 0, duration: 2 }],
      },
    },
  ],
};

async function processMention(world: TestMentionWorld, tweetId: string) {
  const logic = new ProcessTwitterMentionLogic(world.deps);
  const result = await runBoundaryEffect(
    logic.execute({
      payload: { tweetId },
      context: {} as Parameters<typeof logic.execute>[0]["context"],
    }),
  );
  await world.settleBackgroundTasks();
  return result;
}

function addFirstTranscriptMention(world: TestMentionWorld, tweetId: string) {
  world.addMention({
    tweet_id: tweetId,
    mention_text: `@${BOT_HANDLE} transcript`,
    in_reply_to_tweet_id: "600",
  });
  world.enrichedTweets.set("600", NATIVE_VIDEO_TWEET);
}

it("marks a first mention failed when X rejects its first reply", async () => {
  const world = createTestMentionWorld();
  addFirstTranscriptMention(world, "500");
  world.options.failPostNumber = 1;

  expect(await processMention(world, "500")).toEqual({
    processed: true,
    status: "failed",
  });
  expect(world.posts).toEqual([]);
  expect(world.mentions.get("500")).toMatchObject({
    status: "failed",
    failure_reason: 'X rejected the post (cause: {"status":403})',
  });
  expect(world.sentry).toEqual([
    {
      context: "twitter-bot:process-mention",
      error: expect.any(Error),
      extras: { tweetId: "500", mentionId: "mention-500", userId: null },
    },
  ]);
});

it("marks an ignored mention failed when its ignored row write fails", async () => {
  const world = createTestMentionWorld();
  world.addMention({ tweet_id: "501", mention_text: `@${BOT_HANDLE} hi` });
  world.options.command = { intent: "ignored", outputLanguage: "English" };
  world.options.failMentionStatus = "ignored";

  expect(await processMention(world, "501")).toEqual({
    processed: true,
    status: "failed",
  });
  expect(world.mentions.get("501")).toMatchObject({
    status: "failed",
    failure_reason: "mention ignored write failed",
  });
  expect(world.sentry).toEqual([
    {
      context: "twitter-bot:process-mention",
      error: expect.any(Error),
      extras: { tweetId: "501", mentionId: "mention-501", userId: null },
    },
  ]);
});

it("posts one reply when two runs race for the same mention", async () => {
  const world = createTestMentionWorld();
  world.addMention({ tweet_id: "502", mention_text: `@${BOT_HANDLE}` });
  const logic = new ProcessTwitterMentionLogic(world.deps);
  const run = () =>
    runBoundaryEffect(
      logic.execute({
        payload: { tweetId: "502" },
        context: {} as Parameters<typeof logic.execute>[0]["context"],
      }),
    );

  const results = await Promise.all([run(), run()]);
  await world.settleBackgroundTasks();

  expect(results).toHaveLength(2);
  expect(results).toEqual(
    expect.arrayContaining([
      { processed: true, status: "replied", replyTweetIds: ["9001"] },
      { processed: false, status: "processing" },
    ]),
  );
  expect(world.posts).toHaveLength(1);
});

it("reports a failed search sync and stops the finalization after the reply", async () => {
  const world = createTestMentionWorld();
  addFirstTranscriptMention(world, "503");
  world.options.failSearchSync = true;
  const targetId = await mapSharedContentIdDeterministic({
    type: "twitter",
    externalId: "600",
  });

  expect(await processMention(world, "503")).toMatchObject({
    status: "replied",
  });

  expect(world.sentry).toEqual([
    {
      context: "twitter-bot:attach-target-tweet:qdrant-sync",
      error: expect.any(Error),
      extras: { userId: "user-author-1", contentId: targetId },
    },
    {
      context: "twitter-bot:post-reply-finalization",
      error: expect.any(Error),
      extras: { tweetId: "503", mentionId: "mention-503" },
    },
  ]);
  expect(
    world.contentSaves.map((save) => save.input.data.external_id),
  ).not.toContain("9001");
  expect(world.mentions.get("503")).toMatchObject({
    status: "replied",
    user_id: "user-author-1",
    target_user_library_id: null,
    reply_user_library_id: null,
  });
});

it("uses the library row that a failed save already wrote, without a retry", async () => {
  const world = createTestMentionWorld();
  addFirstTranscriptMention(world, "504");
  world.options.libraryFailuresAfterWrite = 1;

  await processMention(world, "504");

  expect(world.libraryAttempts).toBe(1);
  expect(world.mentions.get("504")?.target_user_library_id).toBe(
    world.library[0]?.id,
  );
  expect(world.sentry).toEqual([]);
});

it("posts the source transcript and reports once when the translation fails", async () => {
  const world = createTestMentionWorld();
  addFirstTranscriptMention(world, "505");
  world.options.failTranslation = true;

  expect(await processMention(world, "505")).toMatchObject({
    status: "replied",
  });

  expect(world.posts[0]?.text).toContain("Hello world");
  expect(world.sentry).toEqual([
    {
      context: "twitter-bot:translate-transcript",
      error: new Error("translation failed"),
      extras: { contentEntityId: expect.any(String), language: "English" },
    },
  ]);
});

it("keeps the reply and reports once when the account of a first mention fails", async () => {
  const world = createTestMentionWorld();
  addFirstTranscriptMention(world, "506");
  world.options.failUserCreation = true;

  expect(await processMention(world, "506")).toMatchObject({
    status: "replied",
  });

  expect(world.posts).toHaveLength(1);
  expect(world.mentions.get("506")).toMatchObject({
    status: "replied",
    user_id: null,
  });
  expect(world.sentry).toEqual([
    {
      context: "twitter-bot:post-reply-finalization",
      error: new Error("user creation failed"),
      extras: { tweetId: "506", mentionId: "mention-506" },
    },
  ]);
});

it("reports the failed account of a first mention also when the reply fails", async () => {
  const world = createTestMentionWorld();
  addFirstTranscriptMention(world, "507");
  world.options.failUserCreation = true;
  world.options.failPostNumber = 1;

  expect(await processMention(world, "507")).toMatchObject({
    status: "failed",
  });

  expect(world.sentry.map(({ context }) => context).sort()).toEqual([
    "twitter-bot:post-reply-finalization",
    "twitter-bot:process-mention",
  ]);
});

it("writes the row of a first mention again until a load finds it", async () => {
  const world = createTestMentionWorld();
  addFirstTranscriptMention(world, "508");
  world.options.missingMentionLoadsAfterReply = 1;

  expect(await processMention(world, "508")).toMatchObject({
    status: "replied",
  });

  expect(world.writes).toContain("mention-upsert:received");
  expect(world.mentions.get("508")).toMatchObject({
    status: "replied",
    user_id: "user-author-1",
    reply_thread_tweet_ids: ["9001"],
  });
});
