import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  createRecordedDeps,
  type RecordedCall,
} from "../../social-content/utils/test-recorded-deps";
import { settleEnrichment } from "../../social-content/utils/test-settle-enrichment";
import { enrichFacebookContent } from "../handlers/enrich-facebook-content";

const videoUrl = "https://video.example/one.mp4";

const row = {
  id: "facebook-row",
  type: "facebook",
  user_id: "owner",
  metadata: {
    text: "A post",
    author_id: "42",
    author_name: "Author",
    author_handle: "@Author",
    author_profile_picture_url: " https://img.example/author.png ",
    media: [
      {
        type: "image",
        asset_id: "image-1",
        original_url: "https://img.example/1.png",
      },
      {
        type: "video",
        original_url: "https://video.example/done.mp4",
        transcript: { en: [{ text: "Done", offset: 0, duration: 1 }] },
      },
      {
        type: "video",
        original_url: videoUrl,
        audio_url: "https://video.example/one.m4a",
        duration: 3,
        thumbnail: {
          type: "image",
          asset_id: "thumbnail-1",
          original_url: "https://img.example/2.png",
        },
      },
    ],
  },
};

const transcription = {
  transcription_info: { language: " English " },
  segments: [
    { text: "Hello", start: 1, end: 3, speakerId: "s1" },
    { text: " ", start: 3, end: 4 },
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
      "storage.facebook.getContentEntity": () => row,
      "storage.facebook.uploadImageAsset": undefined,
      "storage.pageInteractions.patchContentEntityMetadata": undefined,
      "services.logger.error": undefined,
      "services.facebook.fetchRemoteAsset": (url: string) => ({
        bytes: `bytes of ${url}`,
        contentType: "image/png",
      }),
      "contentBillingWorkflow.resolveBillingUserIdForEntity": "payer",
      "contentBillingWorkflow.hasUsageBalanceToStartStep": true,
      "contentProcessingWorkflow.recordSummaryAiConnectionUnavailable":
        undefined,
      "imageAnalysisWorkflow.analyzeRemoteImageForIndexing": ({
        sourceUrl,
      }: {
        sourceUrl: string;
      }) => `Description of ${sourceUrl}`,
      "socialProfileAssetsWorkflow.hasStoredImageAssetPath": ({
        assetPath,
      }: {
        assetPath: string;
      }) => assetPath.endsWith("image-1"),
      "socialProfileAssetsWorkflow.buildUnavatarUrl": ({
        handle,
      }: {
        handle: string;
      }) => `https://unavatar.io/facebook/${handle}`,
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
  payload: Partial<Parameters<typeof enrichFacebookContent>[0]> = {},
) {
  const result = await enrichFacebookContent(
    {
      entity_id: " facebook-row ",
      processingRequestId: "request-1",
      ...payload,
    },
    world.deps,
    enrichment.deps,
  );
  return settleEnrichment(result);
}

const refuse = (name: string) => () => {
  throw new Error(`${name} failed`);
};

const patchesOf = ({ world }: ReturnType<typeof createWorld>) =>
  world.inputs("storage.pageInteractions.patchContentEntityMetadata") as Array<{
    patch: { media: unknown[] };
  }>;

const issuesOf = ({ world }: ReturnType<typeof createWorld>) =>
  world.inputs("reportAsyncEnrichmentIssue").map((issue) => {
    const { stage, userId, extras } = issue as Record<string, unknown>;
    return { stage, userId, extras };
  });

beforeEach(() => {
  vi.useFakeTimers({ now: 1_700_000_000_000 });
});

afterEach(() => {
  vi.useRealTimers();
});

it("describes, transcribes and stores the media of a post", async () => {
  const world = createWorld();

  const result = await enrich(world, { waitForEnrichment: true });

  const { inputs, calls } = world.world;
  const [awaitedPatch, finalPatch] = patchesOf(world);
  expect(finalPatch).toMatchInlineSnapshot(`
    {
      "contentEntityId": "facebook-row",
      "patch": {
        "media": [
          {
            "asset_id": "image-1",
            "description": "Description of https://img.example/1.png",
            "original_url": "https://img.example/1.png",
            "type": "image",
          },
          {
            "original_url": "https://video.example/done.mp4",
            "transcript": {
              "en": [
                {
                  "duration": 1,
                  "offset": 0,
                  "text": "Done",
                },
              ],
            },
            "type": "video",
          },
          {
            "audio_url": "https://video.example/one.m4a",
            "duration": 3,
            "original_url": "https://video.example/one.mp4",
            "thumbnail": {
              "asset_id": "thumbnail-1",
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
        ],
      },
    }
  `);
  expect(awaitedPatch).toEqual(finalPatch);
  const background = { success: true, updated: true, message: undefined };
  expect(result).toEqual({
    background,
    required: {
      ...background,
      entity: {
        ...row.metadata,
        id: "facebook-row",
        type: "facebook",
        media: awaitedPatch?.patch.media,
      },
    },
  });
  expect(inputs("transcribeMediaUrlCandidatesWithBilling"))
    .toMatchInlineSnapshot(`
    [
      {
        "billing": {
          "action": "facebook_initial_transcription",
          "details": {
            "contentEntityId": "facebook-row",
            "videoUrl": "https://video.example/one.m4a",
          },
          "userId": "payer",
        },
        "deps": "[deps]",
        "mapResult": "[function]",
        "mediaDurationMs": 3000,
        "speakerId": true,
        "transcriptionProgress": {
          "mediaKey": "1",
          "processingRequestId": "request-1",
        },
        "transcriptionWorkflow": "[mediaEnrichmentWorkflow]",
        "urls": [
          "https://video.example/one.m4a",
          "https://video.example/one.mp4",
        ],
      },
    ]
  `);
  expect(inputs("identifyTranscriptSpeakerIds")).toMatchInlineSnapshot(`
    [
      {
        "context": {
          "authorHandle": "@Author",
          "authorName": "Author",
          "contentType": "facebook",
          "text": "A post",
        },
        "deps": "[deps]",
        "transcript": {
          "en": [
            {
              "duration": 2,
              "offset": 1,
              "speakerId": "s1",
              "text": "Hello",
            },
          ],
        },
      },
    ]
  `);
  expect(
    calls
      .filter(({ path }) => /fetchRemoteAsset|upload/.test(path))
      .map(({ path, args }) => [path, args[0]]),
  ).toMatchInlineSnapshot(`
    [
      [
        "services.facebook.fetchRemoteAsset",
        "https://img.example/2.png",
      ],
      [
        "socialProfileAssetsWorkflow.uploadRemoteProfileImageAssetFromSources",
        {
          "assetPath": "avatars/facebook/42",
          "deps": "[deps]",
          "sourceUrls": [
            "https://unavatar.io/facebook/Author",
            "https://img.example/author.png",
          ],
        },
      ],
      [
        "storage.facebook.uploadImageAsset",
        {
          "assetPath": "global/thumbnail-1",
          "bytes": "bytes of https://img.example/2.png",
          "contentType": "image/png",
        },
      ],
    ]
  `);
});

it("reads the post again when it has no media", async () => {
  const world = createWorld({
    "storage.facebook.getContentEntity": {
      ...row,
      metadata: {
        post_id: "10",
        video_id: "77",
        external_id: "facebook:reel:77",
        media: [],
      },
    },
    "services.facebook.fetchPost": (url: string) => ({
      results: {
        post_id: "10",
        url,
        author: { id: "42", name: "Author" },
        image: { uri: "//img.example/one.png" },
        thumbnail_uri: "https://img.example/two.png",
        video_representations: [
          {
            mime_type: "audio/mp4; codecs=x",
            bandwidth: 9,
            base_url: "https://video.example/9.m4a",
          },
          {
            mime_type: "audio/mp4",
            bandwidth: 3,
            base_url: "https://video.example/3.m4a",
          },
        ],
      },
    }),
  });

  const result = await enrich(world, { skipMediaTranscription: true });

  expect(result.background).toEqual({
    success: true,
    updated: true,
    message: undefined,
  });
  expect(patchesOf(world)[0]?.patch.media).toMatchInlineSnapshot(`
    [
      {
        "asset_id": "b46666ee-35ec-5558-99b3-0d3fde81935b",
        "description": "Description of https://img.example/one.png",
        "original_url": "https://img.example/one.png",
        "type": "image",
      },
      {
        "audio_url": "https://video.example/3.m4a",
        "original_url": "https://video.example/3.m4a",
        "thumbnail": {
          "asset_id": "4237b86e-0f0c-5a44-8195-36a23e374b67",
          "description": "Description of https://img.example/two.png",
          "original_url": "https://img.example/two.png",
          "type": "image",
        },
        "type": "video",
      },
    ]
  `);
  expect(world.world.names()).not.toContain(
    "transcribeMediaUrlCandidatesWithBilling",
  );
});

it("reports a post that cannot be read again", async () => {
  const world = createWorld({
    "storage.facebook.getContentEntity": { ...row, metadata: "broken" },
  });

  const result = await enrich(world, { waitForEnrichment: true });

  expect(result.background).toMatchInlineSnapshot(`
    {
      "message": "Failed to hydrate missing Facebook media from source: Facebook source URL is required",
      "recoverableError": {
        "message": "Failed to hydrate missing Facebook media from source: Facebook source URL is required",
        "stage": "facebook-media-enrichment",
      },
      "success": true,
      "updated": false,
    }
  `);
  expect(issuesOf(world)).toEqual([
    { stage: "hydrate-media", userId: "reader", extras: undefined },
  ]);
});

it("reports each failed step and still finishes the post", async () => {
  const world = createWorld({
    "imageAnalysisWorkflow.analyzeRemoteImageForIndexing":
      refuse("description"),
    transcribeMediaUrlCandidatesWithBilling: refuse("transcription"),
    "services.facebook.fetchRemoteAsset": refuse("asset"),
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

  const result = await enrich(world);

  expect(issuesOf(world)).toMatchInlineSnapshot(`
    [
      {
        "extras": {
          "assetId": "image-1",
        },
        "stage": "analyze-image",
        "userId": "payer",
      },
      {
        "extras": {
          "assetId": "thumbnail-1",
        },
        "stage": "analyze-image",
        "userId": "payer",
      },
      {
        "extras": {
          "videoUrl": "https://video.example/one.m4a",
        },
        "stage": "transcribe-video",
        "userId": "payer",
      },
      {
        "extras": {
          "language": "en",
          "mediaIndex": 1,
        },
        "stage": "generate-video-summary",
        "userId": "payer",
      },
      {
        "extras": undefined,
        "stage": "upload-avatar",
        "userId": "payer",
      },
      {
        "extras": {
          "assetId": "thumbnail-1",
        },
        "stage": "upload-image",
        "userId": "reader",
      },
    ]
  `);
  expect(patchesOf(world)).toEqual([]);
  expect(result.background.updated).toBe(true);
  expect(result.background.message?.split("; ")).toMatchInlineSnapshot(`
    [
      "Failed to analyze Facebook image asset image-1: description failed",
      "Failed to analyze Facebook image asset thumbnail-1: description failed",
      "Failed to transcribe Facebook video asset thumbnail-1: transcription failed",
      "Facebook media description enrichment is still incomplete",
      "Facebook video transcript enrichment is still incomplete",
      "Failed to upload Facebook image asset thumbnail-1: asset failed",
      "Failed to upload Facebook author avatar",
      "Facebook video summary enrichment is still incomplete",
    ]
  `);
});

it("waits for a post that is not stored yet, and gives up after three reads", async () => {
  let reads = 0;
  const late = createWorld({
    "storage.facebook.getContentEntity": () => {
      reads += 1;
      return reads < 3 ? null : row;
    },
  });
  const absent = createWorld({ "storage.facebook.getContentEntity": null });

  const lateResult = enrich(late);
  await vi.advanceTimersByTimeAsync(599);
  expect(reads).toBe(2);
  await vi.advanceTimersByTimeAsync(1);
  expect((await lateResult).background.updated).toBe(true);

  const absentResult = enrich(absent);
  await vi.advanceTimersByTimeAsync(600);
  expect((await absentResult).background).toEqual({
    success: false,
    updated: false,
    message: "Facebook entity not found after retry",
  });
  expect(absent.world.names()).toHaveLength(3);
});

it("stops before the work without an entity id or credits", async () => {
  const poor = createWorld({
    "contentBillingWorkflow.hasUsageBalanceToStartStep": false,
  });

  expect([
    (await enrich(poor, { entity_id: " " })).background.message,
    (await enrich(poor)).background.message,
  ]).toEqual(["No-op: missing entity_id", "No credits"]);
  expect(poor.world.names()).not.toContain(
    "imageAnalysisWorkflow.analyzeRemoteImageForIndexing",
  );
});

const patchPath = "storage.pageInteractions.patchContentEntityMetadata";

it("stores paid results after a short failure of the database", async () => {
  let writes = 0;
  const world = createWorld({
    [patchPath]: () => {
      writes += 1;
      if (writes === 1) throw new Error("connection lost");
    },
  });

  const result = enrich(world, { waitForEnrichment: true });
  const settled = expect(result).resolves.toMatchObject({
    required: { success: true, updated: true },
  });
  await vi.runAllTimersAsync();
  await settled;

  expect(
    world.world.inputs("imageAnalysisWorkflow.analyzeRemoteImageForIndexing"),
  ).toHaveLength(2);
  expect(
    world.world.inputs("transcribeMediaUrlCandidatesWithBilling"),
  ).toHaveLength(1);
});

it("fails one time when the paid results cannot be stored", async () => {
  const world = createWorld({ [patchPath]: refuse("write") });

  const result = await enrichFacebookContent(
    { entity_id: "facebook-row", waitForEnrichment: true },
    world.world.deps,
    world.enrichment.deps,
  );
  if (!("requiredResult" in result)) throw new Error("No required result");
  const settled = Promise.allSettled([
    result.requiredResult,
    result.backgroundResult,
  ]);
  await vi.runAllTimersAsync();

  expect(await settled).toEqual([
    { status: "rejected", reason: new Error("write failed") },
    {
      status: "fulfilled",
      value: expect.objectContaining({ success: false, updated: false }),
    },
  ]);
  expect(world.world.names()).not.toContain("enrichVideoMediaSummaries");
});

it("stores a paid summary before the assets", async () => {
  const world = createWorld({
    "socialProfileAssetsWorkflow.hasStoredImageAssetPath":
      refuse("asset check"),
    enrichVideoMediaSummaries: async ({ media }: { media: unknown[] }) => ({
      media: media.map((item) => ({ ...(item as object), summary: "Paid" })),
      updated: true,
      missingSummaries: false,
    }),
  });

  const result = await enrich(world, { waitForEnrichment: true });

  expect(patchesOf(world).at(-1)?.patch.media).toContainEqual(
    expect.objectContaining({ summary: "Paid" }),
  );
  expect(result.background.recoverableError?.message).toContain(
    "asset check failed",
  );
});

it("keeps a paid transcript when the speakers cannot be named", async () => {
  const world = createWorld({
    identifyTranscriptSpeakerIds: refuse("speaker names"),
  });

  const result = await enrich(world, { waitForEnrichment: true });

  expect(result.background.recoverableError).toBeUndefined();
  expect(issuesOf(world)).toEqual([]);
  expect(patchesOf(world)[0]?.patch.media[2]).toMatchObject({
    transcript: { en: [{ text: "Hello" }] },
  });
});
