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
        en: [
          { text: "Hello world", offset: 0, duration: 2 },
          { text: "Second line", offset: 2, duration: 2 },
        ],
      },
    },
  ],
};

function tweetContentId(tweetId: string) {
  return mapSharedContentIdDeterministic({
    type: "twitter",
    externalId: tweetId,
  });
}

async function processMention(world: TestMentionWorld, tweetId: string) {
  const logic = new ProcessTwitterMentionLogic(world.deps);
  return runBoundaryEffect(
    logic.execute({
      payload: { tweetId },
      context: {} as Parameters<typeof logic.execute>[0]["context"],
    }),
  );
}

it("returns missing and writes nothing for a mention without a stored row", async () => {
  const world = createTestMentionWorld();

  expect(await processMention(world, "100")).toEqual({
    processed: false,
    status: "missing",
  });
  expect(world.writes).toEqual([]);
});

it("returns the stored result of a mention that is already done or in progress", async () => {
  const world = createTestMentionWorld();
  world.addMention({
    tweet_id: "101",
    status: "replied",
    reply_thread_tweet_ids: ["555"],
  });
  world.addMention({ tweet_id: "102", status: "failed" });
  world.addMention({
    tweet_id: "103",
    status: "processing",
    updated_at: new Date().toISOString(),
  });

  expect(await processMention(world, "101")).toEqual({
    processed: true,
    status: "replied",
    replyTweetIds: ["555"],
  });
  expect(await processMention(world, "102")).toEqual({
    processed: true,
    status: "failed",
    replyTweetIds: [],
  });
  expect(await processMention(world, "103")).toEqual({
    processed: false,
    status: "processing",
  });
  expect(world.writes).toEqual([]);
});

it("resets a stale claim and ignores a mention without a command for a known user", async () => {
  const world = createTestMentionWorld();
  world.addMention({
    tweet_id: "104",
    mention_text: `@${BOT_HANDLE} hello there`,
    status: "processing",
    user_id: "user-known",
    updated_at: "2020-01-01T00:00:00.000Z",
  });
  world.options.command = { intent: "ignored", outputLanguage: "English" };

  expect(await processMention(world, "104")).toEqual({
    processed: true,
    status: "ignored",
  });
  expect(world.writes).toEqual([
    "mention:reset",
    "mention:claim",
    "mention:ignored",
  ]);
  expect(world.mentions.get("104")).toMatchObject({
    intent: "ignored",
    status: "ignored",
    user_id: "user-known",
    reply_thread_tweet_ids: [],
    failure_reason: null,
  });
  expect(world.posts).toEqual([]);
});

// The usage reply for a first mention without a command needs
// `timing.replyPostedAt`, which nothing sets before that branch, so the
// reply is never posted. The split keeps this behaviour.
it("posts no usage reply for a first mention without a command", async () => {
  const world = createTestMentionWorld();
  world.addMention({ tweet_id: "105", mention_text: `@${BOT_HANDLE} hi` });
  world.options.command = { intent: "ignored", outputLanguage: "English" };

  expect(await processMention(world, "105")).toEqual({
    processed: true,
    status: "ignored",
  });
  expect(world.posts).toEqual([]);
  expect(world.mentions.get("105")).toMatchObject({
    status: "ignored",
    user_id: null,
  });
});

it("links an existing user to the mention before it continues", async () => {
  const world = createTestMentionWorld();
  world.addMention({ tweet_id: "106", mention_text: `@${BOT_HANDLE} hi` });
  world.options.command = { intent: "ignored", outputLanguage: "English" };
  world.options.existingUser = { id: "user-existing" } as never;

  await processMention(world, "106");

  expect(world.writes).toEqual([
    "mention:claim",
    "mention:update",
    "mention:ignored",
  ]);
  expect(world.mentions.get("106")?.user_id).toBe("user-existing");
  expect(world.resolveExistingUserInputs).toEqual([
    { twitterUserId: "author-1", twitterHandle: "author" },
  ]);
});

it("answers a bare mention without a parent post with annotate guidance", async () => {
  const world = createTestMentionWorld();
  world.addMention({ tweet_id: "107", mention_text: `@${BOT_HANDLE}` });

  expect(await processMention(world, "107")).toEqual({
    processed: true,
    status: "replied",
    replyTweetIds: ["9001"],
  });
  await world.settleBackgroundTasks();

  expect(world.posts).toEqual([
    {
      id: "9001",
      text: `Reply with "@${BOT_HANDLE}" beneath the post you want to annotate.`,
      inReplyToTweetId: "107",
    },
  ]);
  const replyContentId = await tweetContentId("9001");
  expect(world.writes).toEqual([
    "mention:claim",
    "user:user-author-1",
    "mention:update",
    "post:9001",
    "mention:replied",
    "save:twitter:9001",
    "library:" + replyContentId,
    "mention:update",
  ]);
  expect(world.contentSaves[0]).toMatchObject({
    userId: "user-author-1",
    input: {
      data: {
        type: "twitter",
        external_id: "9001",
        author_name: "Memex Garden",
        author_handle: BOT_HANDLE,
      },
      skipBilling: true,
    },
  });
  expect(world.mentions.get("107")).toMatchObject({
    intent: "annotate",
    status: "replied",
    user_id: "user-author-1",
    target_user_library_id: null,
    reply_thread_tweet_ids: ["9001"],
    reply_user_library_id: world.library[0]?.id,
  });
  expect(world.references).toEqual([]);
});

it("answers a bare mention under a post with a contributable share link", async () => {
  const world = createTestMentionWorld();
  world.addMention({
    tweet_id: "108",
    mention_text: `@${BOT_HANDLE}`,
    in_reply_to_tweet_id: "200",
    user_id: "user-known",
  });
  world.enrichedTweets.set("200", NATIVE_VIDEO_TWEET);
  const targetId = await tweetContentId("200");

  expect(await processMention(world, "108")).toEqual({
    processed: true,
    status: "replied",
    replyTweetIds: ["9001"],
  });
  await world.settleBackgroundTasks();

  expect(world.posts).toEqual([
    {
      id: "9001",
      text: `Annotate this post with Memex: https://memex.garden/read/${targetId}?invite=token-1`,
      inReplyToTweetId: "108",
    },
  ]);
  const replyContentId = await tweetContentId("9001");
  expect(world.writes).toEqual([
    "mention:claim",
    "save:twitter:200",
    "library:" + targetId,
    "mention:update",
    `share-link:${targetId}:user-known`,
    "share-permission:collaborate",
    "mention:update",
    "post:9001",
    "mention:replied",
    "save:twitter:9001",
    "library:" + replyContentId,
    "reference",
    "mention:update",
  ]);
  expect(world.references).toEqual([
    {
      userId: "user-known",
      sourceLibraryId: world.library[1]?.id,
      targetLibraryId: world.library[0]?.id,
    },
  ]);
  expect(world.mentions.get("108")).toMatchObject({
    intent: "annotate",
    status: "replied",
    target_user_library_id: world.library[0]?.id,
    reply_user_library_id: world.library[1]?.id,
  });
});

it("saves the annotate target for a first mention and attaches it to the new user", async () => {
  const world = createTestMentionWorld();
  world.addMention({
    tweet_id: "109",
    mention_text: `@${BOT_HANDLE}`,
    in_reply_to_tweet_id: "201",
  });
  world.enrichedTweets.set("201", NATIVE_VIDEO_TWEET);
  world.options.shareAccessMode = "public_link_contribute";
  world.options.libraryFailures = 1;
  const targetId = await tweetContentId("201");

  await processMention(world, "109");
  await world.settleBackgroundTasks();

  expect(world.contentSaves[0]).toMatchObject({
    userId: null,
    input: {
      skipUserLibrary: true,
      skipBilling: true,
      waitForEnrichment: true,
    },
  });
  expect(world.writes.slice(0, 7)).toEqual([
    "mention:claim",
    "user:user-author-1",
    "save:twitter:201",
    "library:" + targetId,
    `search-sync:${targetId}`,
    "mention:update",
    `share-link:${targetId}:user-author-1`,
  ]);
  expect(world.writes).not.toContain("share-permission:collaborate");
  expect(world.mentions.get("109")).toMatchObject({
    status: "replied",
    user_id: "user-author-1",
    target_user_library_id: world.library[0]?.id,
  });
});

it("marks the mention failed with the post error when X rejects the reply", async () => {
  const world = createTestMentionWorld();
  world.addMention({ tweet_id: "110", mention_text: `@${BOT_HANDLE}` });
  world.options.failPostNumber = 1;

  expect(await processMention(world, "110")).toEqual({
    processed: true,
    status: "failed",
  });
  expect(world.mentions.get("110")).toMatchObject({
    status: "failed",
    failure_reason: 'X rejected the post (cause: {"status":403})',
  });
  expect(world.sentry.map((item) => item.context)).toEqual([
    "twitter-bot:process-mention",
  ]);
  expect(world.logs).toEqual([
    { level: "error", message: "Twitter bot mention processing failed" },
  ]);
});

it("marks a mention without text failed before the claim", async () => {
  const world = createTestMentionWorld();
  world.addMention({ tweet_id: "111", mention_text: "" });

  expect(await processMention(world, "111")).toEqual({
    processed: true,
    status: "failed",
  });
  expect(world.writes).toEqual(["mention:failed"]);
  expect(world.mentions.get("111")?.failure_reason).toBe(
    "mentionText is required",
  );
  expect(world.sentry.map((item) => item.context)).toEqual([
    "twitter-bot:process-mention-pre-claim",
  ]);
});

it("marks the mention failed when the target post has no media to transcribe", async () => {
  const world = createTestMentionWorld();
  world.addMention({
    tweet_id: "112",
    mention_text: `@${BOT_HANDLE} transcript`,
    in_reply_to_tweet_id: "202",
    user_id: "user-known",
  });
  world.enrichedTweets.set("202", { text: "No media", media: [] });

  expect(await processMention(world, "112")).toEqual({
    processed: true,
    status: "failed",
  });
  expect(world.posts).toEqual([]);
  expect(world.mentions.get("112")).toMatchObject({
    intent: "transcript",
    status: "failed",
    target_user_library_id: world.library[0]?.id,
    failure_reason: "No video or YouTube media found on target tweet",
  });
});
