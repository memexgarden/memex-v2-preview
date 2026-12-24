import { expect, it } from "vitest";
import {
  createRecordedDeps,
  type RecordedCall,
} from "../../social-content/utils/test-recorded-deps";
import { settleEnrichment } from "../../social-content/utils/test-settle-enrichment";
import { enrichRedditContent } from "./enrich-reddit-content";

const row = {
  id: "reddit-1",
  type: "reddit",
  user_id: "owner",
  metadata: {
    title: "A post",
    author_name: "Author",
    author_handle: "author",
    author_favicon_url: "https://img.example/author.png",
    subreddit_id: "t5_1",
    subreddit_name: "Videos",
    subreddit_favicon_url: "//img.example/sub.png?width=2",
    media: [
      { type: "image", original_url: "https://img.example/1.png" },
      {
        type: "video",
        original_url: "https://v.redd.it/one/DASH_720.mp4",
        duration: 3,
        thumbnail: { type: "image", original_url: "https://img.example/2.png" },
      },
      {
        type: "video",
        asset_id: "stored-video",
        original_url: "https://v.redd.it/two/DASH_720.mp4",
        audio_url: "https://v.redd.it/two/audio.mp4",
        audio_file: { original_url: "https://v.redd.it/two/audio.mp4" },
      },
    ],
  },
};

const transcription = {
  transcription_info: { language: " English " },
  segments: [
    { text: "Hello", start: 1, end: 3, speakerId: "s1" },
    { text: "  ", start: 3, end: 4 },
  ],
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
      "storage.reddit.getRedditContentEntity": () => row,
      "storage.reddit.hasMediaAsset": false,
      "storage.pageInteractions.patchContentEntityMetadata": undefined,
      "services.logger.warn": undefined,
      "services.logger.error": undefined,
      "services.reddit.resolveVideoAudioFileUrl":
        "https://v.redd.it/one/audio.mp4",
      "contentBillingWorkflow.resolveBillingUserIdForEntity": "payer",
      "contentBillingWorkflow.hasUsageBalanceToStartStep": true,
      "imageAnalysisWorkflow.analyzeRemoteImageForIndexing": ({
        sourceUrl,
      }: {
        sourceUrl: string;
      }) => `Description of ${sourceUrl}`,
      "pageInteractionsRuntimeWorkflow.saveContentEntity": { isNew: true },
      "contentProcessingWorkflow.recordSummaryAiConnectionUnavailable":
        undefined,
      "redditMediaWorkflow.uploadRedditImageAsset": undefined,
      "redditMediaWorkflow.uploadRedditVideoAsset": undefined,
      "socialProfileAssetsWorkflow.getSocialAvatarAssetPath": "avatars/author",
      "socialProfileAssetsWorkflow.hasStoredImageAssetPath": false,
      "socialProfileAssetsWorkflow.buildUnavatarUrl": ({
        handle,
      }: {
        handle: string;
      }) => `https://unavatar.io/reddit/${handle}`,
      "socialProfileAssetsWorkflow.uploadRemoteProfileImageAssetFromSources":
        undefined,
      ...answers,
    },
  });
  const enrichment = createRecordedDeps({
    events,
    answers: {
      transcribeMediaUrlCandidatesWithBilling: async (input: {
        mapResult: (value: unknown) => unknown;
      }) => ({
        status: "success",
        mappedResult: input.mapResult(transcription),
        transcription,
      }),
      identifyTranscriptSpeakerIds: { s1: "Author" },
      reportAsyncEnrichmentIssue: undefined,
      hasMissingVideoMediaSummaries: true,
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
  payload: Partial<Parameters<typeof enrichRedditContent>[0]> = {},
) {
  const result = await enrichRedditContent(
    { entity_id: " reddit-1 ", processingRequestId: "request-1", ...payload },
    world.deps,
    enrichment.deps,
  );
  return settleEnrichment(result);
}

it("describes, transcribes and stores the media of a post", async () => {
  const world = createWorld();

  const result = await enrich(world, { waitForEnrichment: true });

  const patches = world.world.inputs(
    "storage.pageInteractions.patchContentEntityMetadata",
  ) as Array<{ patch: { media: unknown } }>;
  expect(result.background).toEqual({
    success: true,
    updated: true,
    message: undefined,
  });
  expect(result.required).toEqual({
    ...result.background,
    entity: {
      ...row.metadata,
      id: "reddit-1",
      type: "reddit",
      media: patches[0]?.patch.media,
    },
  });
  expect(patches[1]).toMatchInlineSnapshot(`
    {
      "contentEntityId": "reddit-1",
      "patch": {
        "media": [
          {
            "asset_id": "d91cb136-e494-5560-ab5e-6be24ae9f8f5",
            "description": "Description of https://img.example/1.png",
            "original_url": "https://img.example/1.png",
            "type": "image",
          },
          {
            "asset_id": "46f94908-9538-5b78-a8ae-652c7000ba8a",
            "audio_file": {
              "original_url": "https://v.redd.it/one/audio.mp4",
            },
            "audio_url": "https://v.redd.it/one/audio.mp4",
            "duration": 3,
            "original_url": "https://v.redd.it/one/DASH_720.mp4",
            "thumbnail": {
              "asset_id": "b4db719a-f944-5bbf-a342-6e1cead54e7b",
              "description": "Description of https://img.example/2.png",
              "original_url": "https://img.example/2.png",
              "type": "image",
            },
            "transcript": {
              "en": [
                {
                  "duration": 2,
                  "offset": 1,
                  "speakerId": "s1",
                  "text": "Hello",
                },
              ],
              "speakerIds": {
                "s1": "Author",
              },
            },
            "type": "video",
          },
          {
            "asset_id": "stored-video",
            "audio_file": {
              "asset_id": undefined,
              "original_url": "https://v.redd.it/two/audio.mp4",
            },
            "audio_url": "https://v.redd.it/two/audio.mp4",
            "original_url": "https://v.redd.it/two/DASH_720.mp4",
            "transcript": {
              "en": [
                {
                  "duration": 2,
                  "offset": 1,
                  "speakerId": "s1",
                  "text": "Hello",
                },
              ],
              "speakerIds": {
                "s1": "Author",
              },
            },
            "type": "video",
          },
        ],
      },
    }
  `);
  expect(world.world.names()).toMatchInlineSnapshot(`
    [
      "storage.reddit.getRedditContentEntity",
      "contentBillingWorkflow.resolveBillingUserIdForEntity",
      "contentBillingWorkflow.hasUsageBalanceToStartStep",
      "imageAnalysisWorkflow.analyzeRemoteImageForIndexing",
      "imageAnalysisWorkflow.analyzeRemoteImageForIndexing",
      "services.reddit.resolveVideoAudioFileUrl",
      "transcribeMediaUrlCandidatesWithBilling",
      "transcribeMediaUrlCandidatesWithBilling",
      "identifyTranscriptSpeakerIds",
      "identifyTranscriptSpeakerIds",
      "hasMissingVideoMediaSummaries",
      "pageInteractionsRuntimeWorkflow.saveContentEntity",
      "storage.pageInteractions.patchContentEntityMetadata",
      "createDeferredEnrichContentResult",
      "enrichVideoMediaSummaries",
      "storage.reddit.hasMediaAsset",
      "redditMediaWorkflow.uploadRedditVideoAsset",
      "storage.reddit.hasMediaAsset",
      "storage.reddit.hasMediaAsset",
      "redditMediaWorkflow.uploadRedditImageAsset",
      "redditMediaWorkflow.uploadRedditVideoAsset",
      "storage.reddit.hasMediaAsset",
      "redditMediaWorkflow.uploadRedditImageAsset",
      "socialProfileAssetsWorkflow.getSocialAvatarAssetPath",
      "socialProfileAssetsWorkflow.hasStoredImageAssetPath",
      "socialProfileAssetsWorkflow.buildUnavatarUrl",
      "socialProfileAssetsWorkflow.uploadRemoteProfileImageAssetFromSources",
      "socialProfileAssetsWorkflow.buildUnavatarUrl",
      "socialProfileAssetsWorkflow.hasStoredImageAssetPath",
      "socialProfileAssetsWorkflow.uploadRemoteProfileImageAssetFromSources",
      "storage.reddit.getRedditContentEntity",
      "storage.pageInteractions.patchContentEntityMetadata",
    ]
  `);
  expect(world.world.inputs("transcribeMediaUrlCandidatesWithBilling"))
    .toMatchInlineSnapshot(`
    [
      {
        "billing": {
          "action": "reddit_initial_transcription",
          "details": {
            "audioFileUrl": "https://v.redd.it/two/audio.mp4",
            "contentEntityId": "reddit-1",
            "videoUrl": "https://v.redd.it/two/DASH_720.mp4",
          },
          "userId": "payer",
        },
        "deps": "[deps]",
        "mapResult": "[function]",
        "mediaDurationMs": undefined,
        "speakerId": true,
        "transcriptionProgress": {
          "mediaKey": "1",
          "processingRequestId": "request-1",
        },
        "transcriptionWorkflow": "[mediaEnrichmentWorkflow]",
        "urls": [
          "https://v.redd.it/two/audio.mp4",
          "https://v.redd.it/two/DASH_720.mp4",
        ],
      },
      {
        "billing": {
          "action": "reddit_initial_transcription",
          "details": {
            "audioFileUrl": "https://v.redd.it/one/audio.mp4",
            "contentEntityId": "reddit-1",
            "videoUrl": "https://v.redd.it/one/DASH_720.mp4",
          },
          "userId": "payer",
        },
        "deps": "[deps]",
        "mapResult": "[function]",
        "mediaDurationMs": 3000,
        "speakerId": true,
        "transcriptionProgress": {
          "mediaKey": "0",
          "processingRequestId": "request-1",
        },
        "transcriptionWorkflow": "[mediaEnrichmentWorkflow]",
        "urls": [
          "https://v.redd.it/one/audio.mp4",
          "https://v.redd.it/one/DASH_720.mp4",
        ],
      },
    ]
  `);
  expect(
    world.world.inputs(
      "socialProfileAssetsWorkflow.uploadRemoteProfileImageAssetFromSources",
    ),
  ).toMatchInlineSnapshot(`
    [
      {
        "assetPath": "avatars/author",
        "deps": "[deps]",
        "sourceUrls": [
          "https://unavatar.io/reddit/author",
          "https://img.example/author.png",
        ],
      },
      {
        "assetPath": "avatars/reddit/t5_1",
        "deps": "[deps]",
        "processing": {
          "format": "webp",
        },
        "sourceUrls": [
          "https://img.example/sub.png",
          "https://unavatar.io/reddit/Videos",
        ],
      },
    ]
  `);
  expect(
    world.world.inputs("pageInteractionsRuntimeWorkflow.saveContentEntity"),
  ).toMatchInlineSnapshot(`
    [
      {
        "data": {
          "external_id": "subreddit:videos",
          "subreddit_name": "Videos",
          "type": "subreddit",
          "url": "https://www.reddit.com/r/Videos/",
        },
        "skipBilling": true,
        "skipUserLibrary": true,
      },
    ]
  `);
});

it("reports each failed step and still finishes the post", async () => {
  const fail = (message: string) => async () => {
    throw new Error(message);
  };
  const world = createWorld({
    "imageAnalysisWorkflow.analyzeRemoteImageForIndexing": fail("no vision"),
    transcribeMediaUrlCandidatesWithBilling: async (input: {
      urls: string[];
    }) => {
      if (input.urls[0]?.includes("/one/")) {
        return {
          status: "empty",
          transcription: {
            provider_error: { message: "silent", code: "MISSING_AUDIO_STREAM" },
          },
        };
      }
      throw new Error("no worker");
    },
    "redditMediaWorkflow.uploadRedditImageAsset": fail("no image upload"),
    "redditMediaWorkflow.uploadRedditVideoAsset": fail("no video upload"),
    "socialProfileAssetsWorkflow.uploadRemoteProfileImageAssetFromSources":
      fail("no avatar"),
  });

  const result = await enrich(world);

  expect(result.background.message?.split("; ")).toMatchInlineSnapshot(`
    [
      "Failed to enrich Reddit image asset https://img.example/1.png: no vision",
      "Failed to enrich Reddit image asset https://img.example/2.png: no vision",
      "Failed to transcribe Reddit video stored-video: no worker",
      "Cloudflare returned no usable Reddit transcript for https://v.redd.it/one/DASH_720.mp4: silent",
      "Reddit media description enrichment is still incomplete",
      "Reddit video transcript enrichment is still incomplete",
      "Failed to upload Reddit video asset stored-video: no video upload",
      "Failed to upload Reddit image asset d91cb136-e494-5560-ab5e-6be24ae9f8f5: no image upload",
      "Failed to upload Reddit video asset 46f94908-9538-5b78-a8ae-652c7000ba8a: no video upload",
    ]
  `);
  expect(result.background.recoverableError?.stage).toBe(
    "reddit-media-enrichment",
  );
  expect(world.world.inputs("reportAsyncEnrichmentIssue"))
    .toMatchInlineSnapshot(`
    [
      {
        "backendSentry": "[services.backendSentry]",
        "contentType": "reddit",
        "entityId": "reddit-1",
        "error": "Error: no vision",
        "extras": {
          "assetId": undefined,
        },
        "stage": "analyze-image",
        "userId": "payer",
      },
      {
        "backendSentry": "[services.backendSentry]",
        "contentType": "reddit",
        "entityId": "reddit-1",
        "error": "Error: no vision",
        "extras": {
          "assetId": undefined,
        },
        "stage": "analyze-image",
        "userId": "payer",
      },
      {
        "backendSentry": "[services.backendSentry]",
        "contentType": "reddit",
        "entityId": "reddit-1",
        "error": "Error: no worker",
        "extras": {
          "assetId": "stored-video",
          "videoUrl": "https://v.redd.it/two/DASH_720.mp4",
        },
        "stage": "transcribe-video",
        "userId": "payer",
      },
      {
        "backendSentry": "[services.backendSentry]",
        "contentType": "reddit",
        "error": "Error: no video upload",
        "extras": {
          "assetId": "stored-video",
        },
        "stage": "upload-video",
        "userId": "reader",
      },
      {
        "backendSentry": "[services.backendSentry]",
        "contentType": "reddit",
        "error": "Error: no image upload",
        "extras": {
          "assetId": "d91cb136-e494-5560-ab5e-6be24ae9f8f5",
        },
        "stage": "upload-image",
        "userId": "reader",
      },
      {
        "backendSentry": "[services.backendSentry]",
        "contentType": "reddit",
        "error": "Error: no video upload",
        "extras": {
          "assetId": "46f94908-9538-5b78-a8ae-652c7000ba8a",
        },
        "stage": "upload-video",
        "userId": "reader",
      },
    ]
  `);
  expect(
    world.world.calls
      .filter((call) => call.path.startsWith("services.logger"))
      .map((call) => call.args[0]),
  ).toMatchInlineSnapshot(`
    [
      "Failed to enrich Reddit image asset",
      "Failed to enrich Reddit image asset",
      "Failed to transcribe Reddit video",
      "Cloudflare returned no usable Reddit transcript",
      "Reddit enrichment completed with media errors",
      "Failed to upload Reddit author avatar",
      "Failed to upload Reddit subreddit avatar",
    ]
  `);
});

it("stops before any paid step when the payer has no credits", async () => {
  const world = createWorld({
    "contentBillingWorkflow.hasUsageBalanceToStartStep": false,
  });

  expect(await enrich(world)).toEqual({
    background: { success: true, updated: false, message: "No credits" },
  });
  expect(world.world.names()).not.toContain(
    "transcribeMediaUrlCandidatesWithBilling",
  );
});

it("does nothing without an entity ID or for another content type", async () => {
  const world = createWorld({
    "storage.reddit.getRedditContentEntity": () => ({ ...row, type: "web" }),
  });

  expect(await enrich(world, { entity_id: " " })).toMatchObject({
    background: { message: "No-op: missing entity_id" },
  });
  expect(await enrich(world)).toMatchObject({
    background: { message: "No-op: Reddit entity not found" },
  });
});

const patchPath = "storage.pageInteractions.patchContentEntityMetadata";
const savePath = "pageInteractionsRuntimeWorkflow.saveContentEntity";
const fail = (message: string) => () => {
  throw new Error(message);
};

async function enrichForSave({
  world,
  enrichment,
}: ReturnType<typeof createWorld>) {
  const result = await enrichRedditContent(
    { entity_id: "reddit-1", waitForEnrichment: true },
    world.deps,
    enrichment.deps,
  );
  if (!("requiredResult" in result)) throw new Error("No required result");
  return Promise.allSettled([result.requiredResult, result.backgroundResult]);
}

it("stores paid results after a short failure of the database", async () => {
  let writes = 0;
  const world = createWorld({
    [patchPath]: () => {
      writes += 1;
      if (writes === 1) throw new Error("connection lost");
    },
  });

  const [required] = await enrichForSave(world);

  expect(required).toMatchObject({
    status: "fulfilled",
    value: { success: true, updated: true },
  });
  expect(
    world.world.inputs("transcribeMediaUrlCandidatesWithBilling"),
  ).toHaveLength(2);
});

it("fails one time when a part of the required work fails", async () => {
  for (const answers of [
    { [patchPath]: fail("no write") },
    { [savePath]: fail("no save") },
    { [patchPath]: fail("no write"), [savePath]: fail("no save") },
  ]) {
    const world = createWorld(answers);

    expect(await enrichForSave(world)).toEqual([
      { status: "rejected", reason: expect.any(Error) },
      {
        status: "fulfilled",
        value: expect.objectContaining({ success: false, updated: false }),
      },
    ]);
  }
}, 20_000);

it("stores a paid summary before the assets", async () => {
  const world = createWorld({
    "storage.reddit.hasMediaAsset": fail("no asset check"),
    "socialProfileAssetsWorkflow.hasStoredImageAssetPath":
      fail("no avatar check"),
    enrichVideoMediaSummaries: async ({ media }: { media: unknown[] }) => ({
      media: media.map((item) => ({
        ...(item as object),
        summary: { en: "Paid" },
      })),
      updated: true,
      missingSummaries: false,
    }),
  });

  const [, background] = await enrichForSave(world);

  expect(background).toMatchObject({
    status: "fulfilled",
    value: {
      success: true,
      message: expect.stringContaining("no asset check"),
    },
  });
  expect(world.world.inputs(patchPath).at(-1)).toMatchObject({
    patch: { media: [{}, { summary: { en: "Paid" } }, {}] },
  });
});

it("keeps a paid transcript when the speakers cannot be named", async () => {
  const world = createWorld({
    identifyTranscriptSpeakerIds: fail("no speaker names"),
  });

  const result = await enrich(world, { waitForEnrichment: true });

  expect(result.background.recoverableError).toBeUndefined();
  expect(world.world.inputs("reportAsyncEnrichmentIssue")).toEqual([]);
  expect(world.world.inputs(patchPath)[0]).toMatchObject({
    patch: { media: [{}, { transcript: { en: [{ text: "Hello" }] } }, {}] },
  });
});
