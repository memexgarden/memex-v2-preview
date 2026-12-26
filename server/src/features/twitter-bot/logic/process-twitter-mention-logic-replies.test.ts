import { mapSharedContentIdDeterministic } from "@app/common/features/core/utils/content/content-id-policy";
import { expect, it } from "vitest";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import {
  BOT_HANDLE,
  createTestMentionWorld,
  testChapterData,
  testSummaryData,
  type TestMentionWorld,
} from "../utils/test-twitter-mention-world";
import { ProcessTwitterMentionLogic } from "./process-twitter-mention-logic";

const FOOTER =
  "Save, search & summarize what you read/watch online :\nmemex.garden/dashboard?tid=author";
const YOUTUBE_VIDEO_ID = "dQw4w9WgXcQ";

function nativeVideo(text: string, extra: Record<string, unknown> = {}) {
  return {
    type: "video",
    original_url: `https://video.example/${text}.mp4`,
    transcript: {
      en: [
        { text: `${text} first line`, offset: 0, duration: 2 },
        { text: `${text} second line`, offset: 65, duration: 2 },
      ],
    },
    ...extra,
  };
}

function tweetContentId(tweetId: string) {
  return mapSharedContentIdDeterministic({
    type: "twitter",
    externalId: tweetId,
  });
}

function addYoutubeReference(world: TestMentionWorld, tweetId: string) {
  world.addContentEntity({
    id: "yt-entity-1",
    type: "youtube",
    external_id: YOUTUBE_VIDEO_ID,
    lifecycle_status: null,
    metadata: {
      title: "Video title",
      media: [
        {
          type: "video",
          transcript: {
            en: [{ text: "YouTube line", offset: 0, duration: 3 }],
          },
        },
      ],
    },
  });
  world.enrichedTweets.set(tweetId, {
    text: "Look at this video",
    author_name: "Author",
    media: [
      {
        type: "youtube",
        asset_id: "yt-entity-1",
        original_url: `https://www.youtube.com/watch?v=${YOUTUBE_VIDEO_ID}`,
      },
    ],
  });
}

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

it("posts a transcript thread for a first mention and finishes the new user's library after the reply", async () => {
  const world = createTestMentionWorld();
  world.addMention({
    tweet_id: "300",
    mention_text: `@${BOT_HANDLE} transcript`,
    in_reply_to_tweet_id: "400",
  });
  world.enrichedTweets.set("400", {
    text: "Watch",
    author_name: "Author",
    media: [nativeVideo("clip")],
  });
  world.options.command = { intent: "transcript", outputLanguage: "German" };
  const targetId = await tweetContentId("400");
  const replyContentId = await tweetContentId("9001");

  expect(await processMention(world, "300")).toEqual({
    processed: true,
    status: "replied",
    replyTweetIds: ["9001"],
  });

  expect(world.posts).toMatchInlineSnapshot(`
    [
      {
        "id": "9001",
        "inReplyToTweetId": "300",
        "text": "Transcribed with Memex, the bookmarking tool for humans and agents

    → [00:00]
    clip first line clip second line

    Save, search & summarize what you read/watch online :
    memex.garden/dashboard?tid=author",
      },
    ]
  `);
  expect(world.workflowCalls.translate).toMatchObject([
    { outputLanguage: "German", sourceLanguageByVideoIndex: { 0: "en" } },
  ]);
  expect(world.writes).toEqual([
    "mention:claim",
    "user:user-author-1",
    "save:twitter:400",
    "mention:update",
    "post:9001",
    "mention:update",
    "mention:replied",
    "mention:replied",
    "library:" + targetId,
    `search-sync:${targetId}`,
    "mention:replied",
    "save:twitter:9001",
    "library:" + replyContentId,
    "reference",
    "mention:replied",
    "mention-upsert:replied",
  ]);
  expect(world.mentions.get("300")).toMatchObject({
    intent: "transcript",
    status: "replied",
    user_id: "user-author-1",
    reply_thread_tweet_ids: ["9001"],
    target_user_library_id: world.library[0]?.id,
    reply_user_library_id: world.library[1]?.id,
    failure_reason: null,
  });
});

it("posts a YouTube summary for a known user and stores the generated summary", async () => {
  const world = createTestMentionWorld();
  world.addMention({
    tweet_id: "301",
    mention_text: `@${BOT_HANDLE} summarize`,
    in_reply_to_tweet_id: "401",
    user_id: "user-known",
  });
  world.users.set("user-known", {
    id: "user-known",
    twitterHandle: "stored_handle",
  } as never);
  addYoutubeReference(world, "401");
  const targetId = await tweetContentId("401");

  expect(await processMention(world, "301")).toEqual({
    processed: true,
    status: "replied",
    replyTweetIds: ["9001"],
  });

  expect(world.posts).toEqual([
    {
      id: "9001",
      text: `Summary of the video "Video title" by Memex, the bookmarking tool for humans and agents\ngenerated summary\n${FOOTER}`,
      inReplyToTweetId: "301",
    },
  ]);
  expect(world.workflowCalls.summary).toMatchObject([
    {
      outputLanguage: "English",
      sourceTweetAuthorName: "Author",
      sourceTweetText: "Look at this video",
      existingSummaryData: null,
      billingContext: {
        billingScope: "content_entity_processing",
        processingJobId: "301",
      },
    },
  ]);
  expect(world.metadataPatches).toMatchObject([
    {
      contentEntityId: "yt-entity-1",
      patch: {
        media: [
          {
            type: "video",
            summary_data: { en: testSummaryData("generated summary") },
          },
        ],
      },
    },
  ]);
  expect(world.writes).toEqual([
    "mention:claim",
    "save:twitter:401",
    "library:" + targetId,
    "mention:update",
    "patch:yt-entity-1",
    "mention:update",
    "post:9001",
    "mention:update",
    "save:twitter:9001",
    "library:" + (await tweetContentId("9001")),
    "reference",
    "mention:replied",
    "save:twitterProfile:stored_handle",
  ]);
  expect(world.contentSaves.at(-1)).toMatchObject({
    userId: "user-known",
    input: { skipUserLibrary: true, data: { author_handle: "stored_handle" } },
  });
});

it("puts the footer only on the last chapter reply of several native videos", async () => {
  const world = createTestMentionWorld();
  world.addMention({
    tweet_id: "302",
    mention_text: `@${BOT_HANDLE} chapters`,
    in_reply_to_tweet_id: "402",
    user_id: "user-known",
  });
  world.enrichedTweets.set("402", {
    text: "Two clips",
    media: [
      nativeVideo("one"),
      nativeVideo("two", {
        chapter_data: { english: testChapterData("stored chapter") },
      }),
    ],
  });
  const targetId = await tweetContentId("402");

  await processMention(world, "302");

  expect(world.workflowCalls.chapters).toMatchObject([
    { footer: "", existingChapterData: null },
    { footer: "", existingChapterData: testChapterData("stored chapter") },
  ]);
  expect(world.posts.map((post) => post.text)).toEqual([
    "Chapters by Memex, the bookmarking tool for humans and agents:\ngenerated chapter",
    `Chapters by Memex, the bookmarking tool for humans and agents:\nstored chapter\n\n${FOOTER}`,
  ]);
  expect(world.posts.map((post) => post.inReplyToTweetId)).toEqual([
    "302",
    "9001",
  ]);
  expect(world.metadataPatches).toHaveLength(1);
  expect(world.metadataPatches[0]?.contentEntityId).toBe(targetId);
});

it("posts the native summary when its storage fails and reports the failure", async () => {
  const world = createTestMentionWorld();
  world.addMention({
    tweet_id: "303",
    mention_text: `@${BOT_HANDLE} tldr`,
    in_reply_to_tweet_id: "403",
    user_id: "user-known",
  });
  world.enrichedTweets.set("403", {
    text: "One clip",
    media: [nativeVideo("solo")],
  });
  world.options.failPatches = true;

  expect(await processMention(world, "303")).toMatchObject({
    status: "replied",
  });
  expect(world.posts.map((post) => post.text)).toEqual([
    `Summary by Memex, the bookmarking tool for humans and agents:\ngenerated summary\n${FOOTER}`,
  ]);
  expect(world.sentry.map((item) => item.context)).toEqual([
    "twitter-bot:persist-structured-video-summary",
  ]);
});

it("reuses a stored post with a transcript and posts a YouTube transcript first", async () => {
  const world = createTestMentionWorld();
  world.addMention({
    tweet_id: "304",
    mention_text: `@${BOT_HANDLE} transcript`,
    in_reply_to_tweet_id: "404",
    user_id: "user-known",
  });
  addYoutubeReference(world, "404");
  const targetId = await tweetContentId("404");
  world.addContentEntity({
    id: targetId,
    type: "twitter",
    external_id: "404",
    lifecycle_status: "enrichment-done",
    metadata: {
      text: "Stored post",
      media: [
        ...((world.enrichedTweets.get("404")?.media as unknown[]) ?? []),
        nativeVideo("stored"),
      ],
    },
  });
  world.addLibraryEntry({
    id: "library-existing",
    userId: "user-known",
    contentId: targetId,
  });

  await processMention(world, "304");

  expect(world.contentSaves.map((save) => save.input.data.external_id)).toEqual(
    ["9001", "author"],
  );
  expect(world.posts).toMatchInlineSnapshot(`
    [
      {
        "id": "9001",
        "inReplyToTweetId": "304",
        "text": "Transcribed "Video title" with Memex, the bookmarking tool for humans and agents

    → [00:00]
    YouTube line

    Save, search & summarize what you read/watch online :
    memex.garden/dashboard?tid=author",
      },
      {
        "id": "9002",
        "inReplyToTweetId": "304",
        "text": "Transcribed with Memex, the bookmarking tool for humans and agents

    → [00:00]
    stored first line stored second line

    Save, search & summarize what you read/watch online :
    memex.garden/dashboard?tid=author",
      },
    ]
  `);
  expect(world.mentions.get("304")).toMatchObject({
    target_user_library_id: "library-existing",
    reply_thread_tweet_ids: world.posts.map((post) => post.id),
  });
});
