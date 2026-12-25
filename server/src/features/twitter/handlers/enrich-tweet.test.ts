import { Effect } from "effect";
import { expect, it } from "vitest";
import {
  createRecordedDeps,
  type RecordedCall,
} from "../../social-content/utils/test-recorded-deps";
import { settleEnrichment } from "../../social-content/utils/test-settle-enrichment";
import { readFileSync } from "node:fs";
import { RAW_TWEET_FIXTURE_PATH } from "../testing/fixtures";
import { enrichTweet } from "./enrich-tweet";

const video = {
  type: "video",
  original_url: "https://video.twimg.com/ext_tw_video/1/vid/one.mp4",
  audio_url: "https://video.twimg.com/ext_tw_video/1/pl/one.m3u8",
  thumbnail: {
    type: "image",
    asset_id: "thumbnail-1",
    original_url: "https://pbs.twimg.com/thumb.jpg",
  },
};

const row = {
  id: "tweet-row",
  type: "twitter",
  external_id: "2033205282717741395",
  user_id: "owner",
  metadata: {
    title: "Title",
    text: "Hello @NASA and @author, read https://example.com/article.",
    author_name: "Author",
    author_handle: "@Author",
    media: [
      {
        type: "image",
        asset_id: "image-1",
        original_url: "https://pbs.twimg.com/1.jpg",
      },
      video,
      {
        type: "youtube",
        original_url: "https://www.youtube.com/watch?v=DIa0MYJzM5I",
      },
    ],
  },
};

const settledRow = {
  ...row,
  metadata: { author_handle: "author", text: "Nothing to do", media: [] },
};

function createWorld(answers: Record<string, unknown> = {}) {
  const events: RecordedCall[] = [];
  const world = createRecordedDeps({
    events,
    values: {
      userId: "reader",
      "contentBillingWorkflow.PROCESSING_INSUFFICIENT_CREDITS_MESSAGE":
        "No credits",
    },
    answers: {
      "storage.twitter.getTweetContentEntity": () => row,
      "storage.twitter.getTweetMetadata": () => row.metadata,
      "storage.twitterCredentials.getCredentialsForDispatch": {
        status: { configured: false },
      },
      "storage.pageInteractions.patchContentEntityMetadata": undefined,
      "storage.pageInteractions.upsertContentEntityRelationship": undefined,
      "services.logger.error": undefined,
      "services.backendSentry.captureException": undefined,
      "services.twitter.fetchTweet": () =>
        JSON.parse(readFileSync(RAW_TWEET_FIXTURE_PATH, "utf8")),
      "contentBillingWorkflow.resolveBillingUserIdForEntity": "payer",
      "contentBillingWorkflow.hasUsageBalanceToStartStep": true,
      "contentProcessingWorkflow.recordSummaryAiConnectionUnavailable":
        undefined,
      "pageInteractionsRuntimeWorkflow.syncSearchContentUserIds": undefined,
      "pageInteractionsRuntimeWorkflow.saveContentEntity": ({
        data,
      }: {
        data: { type: string; external_id?: string };
      }) => ({
        isNew: data.external_id === "nasa",
        entity:
          data.type === "twitterProfile"
            ? {
                type: "twitterProfile",
                author_name: ` Name of ${data.external_id} `,
                author_handle: data.external_id,
              }
            : { contentEntityId: "article-row" },
      }),
      "twitterWorkflow.resolveBroadcastReplay": (entry: unknown) => entry,
      "twitterWorkflow.enrichTweetVideosWithTranscripts": ({
        videos,
        speakerContext,
      }: {
        videos: Array<Record<string, unknown>>;
        speakerContext: Effect.Effect<unknown>;
      }) =>
        Effect.map(speakerContext, (context) => {
          events.push({ path: "speakerContext", args: [context] });
          return {
            updated: true,
            videos: videos.map((entry) =>
              entry.type === "video"
                ? { ...entry, transcript_status: "empty" }
                : { ...entry, asset_id: "youtube-row" },
            ),
          };
        }),
      "twitterWorkflow.hasTwitterImageAsset": ({
        assetId,
      }: {
        assetId: string;
      }) => assetId === "image-1",
      "twitterWorkflow.uploadTwitterImageAsset": undefined,
      "twitterWorkflow.getTwitterProfileData": async () => ({
        media: [
          { type: "banner", original_url: "https://pbs.twimg.com/banner.jpg" },
          { type: "avatar", original_url: "https://pbs.twimg.com/avatar.jpg" },
        ],
      }),
      "socialProfileAssetsWorkflow.hasStoredImageAssetPath": async () => false,
      "socialProfileAssetsWorkflow.buildUnavatarUrl":
        "https://unavatar.io/x/Author",
      "socialProfileAssetsWorkflow.uploadRemoteProfileImageAssetFromSources":
        async () => undefined,
      ...answers,
    },
  });
  const enrichment = createRecordedDeps({
    events,
    answers: {
      analyzeRemoteImageForIndexing: ({ sourceUrl }: { sourceUrl: string }) =>
        `Description of ${sourceUrl}`,
      reportAsyncEnrichmentIssue: undefined,
      hasMissingVideoMediaSummaries: false,
      enrichVideoMediaSummaries: async ({ media }: { media: unknown }) => ({
        media,
        updated: false,
        missingSummaries: false,
      }),
      createDeferredEnrichContentResult: (result: unknown) => result,
      ...answers,
    },
  });
  return { world, enrichment };
}

async function enrich(
  { world, enrichment }: ReturnType<typeof createWorld>,
  payload: Partial<Parameters<typeof enrichTweet>[0]> = {},
) {
  const result = await enrichTweet(
    { entity_id: " tweet-row ", processingRequestId: "request-1", ...payload },
    world.deps,
    enrichment.deps,
  );
  return settleEnrichment(result);
}

const stagesOf = ({ world }: ReturnType<typeof createWorld>) =>
  world
    .inputs("reportAsyncEnrichmentIssue")
    .map((issue) => (issue as { stage: string }).stage);

it("describes, transcribes and stores the media of a tweet", async () => {
  const world = createWorld();

  const result = await enrich(world, {
    waitForEnrichment: true,
    provider: "provider" as never,
  });

  const { inputs } = world.world;
  const patches = inputs(
    "storage.pageInteractions.patchContentEntityMetadata",
  ) as Array<{ patch: { media: unknown } }>;
  expect(patches).toHaveLength(1);
  const [awaitedPatch] = patches;
  expect(awaitedPatch).toMatchInlineSnapshot(`
    {
      "contentEntityId": "tweet-row",
      "patch": {
        "media": [
          {
            "asset_id": "image-1",
            "description": "Description of https://pbs.twimg.com/1.jpg",
            "original_url": "https://pbs.twimg.com/1.jpg",
            "type": "image",
          },
          {
            "audio_url": "https://video.twimg.com/ext_tw_video/1/pl/one.m3u8",
            "original_url": "https://video.twimg.com/ext_tw_video/1/vid/one.mp4",
            "thumbnail": {
              "asset_id": "thumbnail-1",
              "description": "Description of https://pbs.twimg.com/thumb.jpg",
              "original_url": "https://pbs.twimg.com/thumb.jpg",
              "type": "image",
            },
            "transcript_status": "empty",
            "type": "video",
          },
          {
            "asset_id": "youtube-row",
            "original_url": "https://www.youtube.com/watch?v=DIa0MYJzM5I",
            "type": "youtube",
          },
        ],
      },
    }
  `);
  const background = { success: true, updated: true, message: undefined };
  expect(result).toEqual({
    background,
    required: {
      ...background,
      entity: {
        ...row.metadata,
        id: "tweet-row",
        type: "twitter",
        external_id: row.external_id,
        media: awaitedPatch?.patch.media,
      },
    },
  });
  expect(inputs("speakerContext")).toMatchInlineSnapshot(`
    [
      {
        "authorHandle": "@Author",
        "authorName": "Author",
        "mentionedProfiles": [
          {
            "handle": "@author",
            "name": "Name of author",
          },
          {
            "handle": "@nasa",
            "name": "Name of nasa",
          },
        ],
        "text": "Hello @NASA and @author, read https://example.com/article.",
        "title": "Title",
      },
    ]
  `);
  expect(
    inputs("twitterWorkflow.enrichTweetVideosWithTranscripts").map((input) => {
      const { videos, speakerContext, ...rest } = input as Record<
        string,
        unknown
      >;
      return rest;
    }),
  ).toMatchInlineSnapshot(`
    [
      {
        "billing": {
          "action": "twitter_initial_transcription",
          "details": {
            "contentEntityId": "tweet-row",
            "tweetId": "2033205282717741395",
          },
          "userId": "payer",
        },
        "contentEnrichment": "[deps]",
        "deps": "[deps]",
        "failOnVideoTranscriptError": true,
        "processingRequestId": "request-1",
        "transcriptSourceUrlsByVideoKey": {
          "https://pbs.twimg.com/thumb.jpg": "https://video.twimg.com/ext_tw_video/1/pl/one.m3u8",
        },
        "tweetId": "2033205282717741395",
      },
    ]
  `);
  expect(inputs("pageInteractionsRuntimeWorkflow.saveContentEntity"))
    .toMatchInlineSnapshot(`
    [
      {
        "data": {
          "external_id": "author",
          "type": "twitterProfile",
        },
        "provider": "provider",
        "skipBilling": true,
        "skipUserLibrary": true,
        "waitForFetch": true,
      },
      {
        "data": {
          "external_id": "nasa",
          "type": "twitterProfile",
        },
        "provider": "provider",
        "skipBilling": true,
        "skipUserLibrary": true,
        "waitForFetch": true,
      },
      {
        "data": {
          "external_id": "author",
          "type": "twitterProfile",
        },
        "provider": "provider",
        "skipBilling": true,
        "skipUserLibrary": true,
      },
      {
        "data": {
          "type": "web",
          "url": "https://example.com/article",
        },
        "requireSharedWebPage": true,
        "skipBilling": true,
        "skipUserLibrary": false,
        "waitForIndexing": true,
      },
    ]
  `);
  expect(inputs("twitterWorkflow.uploadTwitterImageAsset"))
    .toMatchInlineSnapshot(`
    [
      {
        "media": {
          "asset_id": "thumbnail-1",
          "description": "Description of https://pbs.twimg.com/thumb.jpg",
          "original_url": "https://pbs.twimg.com/thumb.jpg",
          "type": "image",
        },
      },
    ]
  `);
  expect(
    inputs(
      "socialProfileAssetsWorkflow.uploadRemoteProfileImageAssetFromSources",
    ),
  ).toMatchInlineSnapshot(`
    [
      {
        "assetPath": "avatars/twitter/Author",
        "deps": "[deps]",
        "sourceUrls": [
          "https://pbs.twimg.com/avatar.jpg",
          "https://unavatar.io/x/Author",
        ],
      },
    ]
  `);
  expect(world.world.names()).not.toContain("services.twitter.fetchTweet");
});

it("reads the tweet again when a stored video has no usable audio source", async () => {
  const world = createWorld({
    "storage.twitter.getTweetContentEntity": {
      ...row,
      metadata: {
        ...row.metadata,
        media: [
          {
            ...video,
            audio_url:
              "https://video.twimg.com/ext_tw_video/1/pl/avc1/one.m3u8",
          },
        ],
      },
    },
  });

  await enrich(world, { provider: "provider" as never });

  const call = world.world.calls.find(
    ({ path }) => path === "services.twitter.fetchTweet",
  );
  expect(call?.args).toEqual([row.external_id, { provider: "provider" }]);
  expect(
    world.world
      .inputs("twitterWorkflow.enrichTweetVideosWithTranscripts")
      .map(
        (input) =>
          (input as { transcriptSourceUrlsByVideoKey: unknown })
            .transcriptSourceUrlsByVideoKey,
      ),
  ).toMatchInlineSnapshot(`
    [
      {
        "https://pbs.twimg.com/amplify_video_thumb/2033205206637322240/img/QP6iq_d2uOTkAKgk.jpg": "https://video.twimg.com/amplify_video/2033205206637322240/pl/hDCbSnwRzCVenx3M.m3u8?v=c32",
      },
    ]
  `);
});

it("does not use the unusable audio source when the tweet has no id", async () => {
  const world = createWorld({
    "storage.twitter.getTweetContentEntity": {
      ...row,
      external_id: null,
      metadata: {
        ...row.metadata,
        media: [
          {
            ...video,
            audio_url:
              "https://video.twimg.com/ext_tw_video/1/pl/avc1/one.m3u8",
          },
        ],
      },
    },
  });

  await enrich(world);

  expect(
    world.world.inputs("twitterWorkflow.enrichTweetVideosWithTranscripts"),
  ).toMatchObject([{ transcriptSourceUrlsByVideoKey: undefined }]);
});

it("reports each failed step and still finishes the tweet", async () => {
  const refuse = (name: string) => () => {
    throw new Error(`${name} failed`);
  };
  const world = createWorld({
    "storage.twitter.getTweetContentEntity": {
      ...row,
      metadata: {
        ...row.metadata,
        media: [
          row.metadata.media[0],
          { ...video, audio_url: "" },
          row.metadata.media[2],
        ],
      },
    },
    analyzeRemoteImageForIndexing: refuse("description"),
    "services.twitter.fetchTweet": refuse("fetch"),
    "pageInteractionsRuntimeWorkflow.saveContentEntity": ({
      data,
      waitForFetch,
    }: {
      data: { type: string };
      waitForFetch?: boolean;
    }) => {
      if (data.type !== "twitterProfile" || waitForFetch) {
        throw new Error("save failed");
      }
      return { isNew: false };
    },
    "twitterWorkflow.enrichTweetVideosWithTranscripts": ({
      videos,
      speakerContext,
    }: {
      videos: unknown[];
      speakerContext: Effect.Effect<unknown>;
    }) =>
      Effect.map(speakerContext, (context) => {
        expect(context).toMatchObject({
          mentionedProfiles: [{ handle: "@author" }, { handle: "@nasa" }],
        });
        return { videos, updated: false };
      }),
    "twitterWorkflow.hasTwitterImageAsset": refuse("asset"),
    "twitterWorkflow.getTwitterProfileData": refuse("profile"),
    "socialProfileAssetsWorkflow.uploadRemoteProfileImageAssetFromSources":
      refuse("avatar"),
    enrichVideoMediaSummaries: async ({
      media,
      onError,
    }: {
      media: unknown;
      onError: (error: Error, context: unknown) => Promise<void>;
    }) => {
      await onError(new Error("summary failed"), {
        mediaIndex: 1,
        language: "en",
      });
      return { media, updated: false, missingSummaries: true };
    },
  });

  const result = await enrich(world, { waitForEnrichment: true });

  expect(stagesOf(world).toSorted()).toMatchInlineSnapshot(`
    [
      "analyze-image",
      "analyze-image",
      "cache-image",
      "cache-image",
      "generate-video-summary",
      "refresh-transcript-sources",
      "save-mentioned-twitter-profile",
      "save-mentioned-twitter-profile",
      "upload-avatar",
    ]
  `);
  expect(
    world.world
      .names()
      .filter((name) => name.endsWith("patchContentEntityMetadata")),
  ).toEqual([]);
  expect({
    required: { ...result.required, entity: undefined },
    background: result.background,
  }).toMatchInlineSnapshot(`
    {
      "background": {
        "message": "Twitter media description enrichment is still incomplete; Twitter video transcript enrichment is still incomplete; Failed to cache Twitter image asset image-1: asset failed; Failed to cache Twitter image asset thumbnail-1: asset failed; Twitter video summary enrichment is still incomplete",
        "recoverableError": {
          "message": "Twitter media description enrichment is still incomplete; Twitter video transcript enrichment is still incomplete; Failed to cache Twitter image asset image-1: asset failed; Failed to cache Twitter image asset thumbnail-1: asset failed; Twitter video summary enrichment is still incomplete",
          "stage": "twitter-media-enrichment",
        },
        "success": true,
        "updated": true,
      },
      "required": {
        "entity": undefined,
        "message": "Twitter media description enrichment is still incomplete; Twitter video transcript enrichment is still incomplete; Could not index 1 linked article",
        "recoverableError": {
          "message": "Twitter media description enrichment is still incomplete; Twitter video transcript enrichment is still incomplete; Could not index 1 linked article",
          "stage": "twitter-media-enrichment",
        },
        "success": true,
        "updated": false,
      },
    }
  `);
  expect(
    world.world.calls
      .filter(({ path }) => path === "services.logger.error")
      .map(({ args }) => args[0]),
  ).toMatchInlineSnapshot(`
    [
      "Failed to enrich Twitter image asset",
      "Failed to enrich Twitter image asset",
      "Failed to save mentioned Twitter profile",
      "Failed to save mentioned Twitter profile",
      "[enrich-content:twitter] Failed to refresh transient Twitter transcript sources",
      "Failed to cache Twitter image asset",
      "Failed to cache Twitter image asset",
      "Failed to fetch Twitter profile avatar",
      "Failed to upload Twitter author avatar",
    ]
  `);
});

it("fails when a broadcast replay cannot be resolved", async () => {
  const world = createWorld({
    "twitterWorkflow.resolveBroadcastReplay": () => {
      throw new Error("no replay");
    },
  });

  await expect(enrich(world)).rejects.toThrow("no replay");
  expect(stagesOf(world)).toContain("resolve-broadcast-replay");
});

it("counts a stored article link also when its search update fails", async () => {
  const world = createWorld({
    "storage.twitter.getTweetContentEntity": {
      ...settledRow,
      metadata: {
        ...settledRow.metadata,
        text: "Read https://example.com/article.",
      },
    },
    "pageInteractionsRuntimeWorkflow.saveContentEntity": {
      isNew: false,
      entity: { contentEntityId: "article-row" },
    },
    "pageInteractionsRuntimeWorkflow.syncSearchContentUserIds": async () => {
      throw new Error("no search");
    },
    "socialProfileAssetsWorkflow.hasStoredImageAssetPath": async () => true,
  });

  const { background } = await enrich(world);

  expect(background).toMatchObject({
    updated: true,
    message: "Could not index 1 linked article",
  });
});

it("does nothing for a tweet that is complete", async () => {
  const world = createWorld({
    "storage.twitter.getTweetContentEntity": settledRow,
    "storage.twitter.getTweetMetadata": settledRow.metadata,
    "pageInteractionsRuntimeWorkflow.saveContentEntity": { isNew: false },
    "socialProfileAssetsWorkflow.hasStoredImageAssetPath": async () => true,
  });

  expect(await enrich(world)).toEqual({
    background: {
      success: true,
      updated: false,
      message: "No-op: tweet already enriched",
      recoverableError: undefined,
    },
  });
  expect(world.world.names()).not.toContain(
    "contentBillingWorkflow.resolveBillingUserIdForEntity",
  );
});

it("stops before the work without an entity, a tweet or credits", async () => {
  const missing = createWorld({
    "storage.twitter.getTweetContentEntity": { ...row, type: "web" },
  });
  const poor = createWorld({
    "contentBillingWorkflow.hasUsageBalanceToStartStep": false,
  });

  expect([
    (await enrich(missing, { entity_id: " " })).background.message,
    (await enrich(missing)).background.message,
    (await enrich(poor)).background.message,
  ]).toEqual([
    "No-op: missing entity_id",
    "No-op: Twitter entity not found",
    "No credits",
  ]);
  expect(poor.world.names()).not.toContain(
    "pageInteractionsRuntimeWorkflow.saveContentEntity",
  );
});
