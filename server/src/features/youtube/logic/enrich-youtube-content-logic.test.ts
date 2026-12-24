import { expect, it } from "vitest";
import {
  createRecordedDeps,
  type RecordedCall,
} from "../../social-content/utils/test-recorded-deps";
import {
  failOnce,
  FAILED_ONCE,
} from "../../social-content/utils/test-enrichment-workflow";
import { settleEnrichment } from "../../social-content/utils/test-settle-enrichment";
import { buildYoutubeNoSpeechTranscriptSegments } from "../utils/get-transcript-data";
import { EnrichYoutubeContentLogic } from "./enrich-youtube-content-logic";

type LogicDeps = ConstructorParameters<typeof EnrichYoutubeContentLogic>[0];

const thumbnail = {
  type: "image",
  asset_id: "thumbnail-1",
  original_url: "https://img.example/1.jpg",
};
const captions = { en: [{ text: "Hello", offset: 1, duration: 2 }] };
const videoWith = (extra: Record<string, unknown> = {}) => ({
  type: "video",
  original_url: "https://video.example/one.mp4",
  thumbnail,
  ...extra,
});

const row = (video = videoWith(), extra: Record<string, unknown> = {}) => ({
  id: "youtube-row",
  type: "youtube",
  external_id: "video-1",
  lifecycle_status: null,
  metadata: {
    title: "Stored title",
    channel_id: "channel-1",
    channel_title: " Channel ",
    media: [video],
  },
  ...extra,
});

const completeRow = (extra: Record<string, unknown> = {}) =>
  row(
    videoWith({
      transcript: captions,
      summary: { en: "Stored summary" },
      thumbnail: { ...thumbnail, description: "Stored description" },
    }),
    extra,
  );

function createWorld(answers: Record<string, unknown> = {}) {
  const events: RecordedCall[] = [];
  const world = createRecordedDeps({
    events,
    answers: {
      "storage.youtube.getContentEntity": () => row(),
      "storage.youtube.upsertVideoContentEntity": undefined,
      "storage.pageInteractions.patchContentEntityMetadata": undefined,
      "storage.pageInteractions.setContentEntityMetadataStatus": undefined,
      "storage.pageInteractions.getContentEntityByExternalId": null,
      "services.logger.error": undefined,
      "services.backendSentry.captureException": undefined,
      "services.youtubeTranscripts.fetchVideoInfo": async () => ({
        title: "Video title",
        channel_thumbnail: [
          { url: "https://img.example/small.jpg", width: 1 },
          { url: "https://img.example/large.jpg", width: 9 },
        ],
      }),
      "imageAnalysisWorkflow.analyzeRemoteImageForIndexing": "A thumbnail",
      "youtubeTranscriptWorkflow.hydrateStoredTranscript": (
        metadata: unknown,
      ) => metadata,
      "youtubeTranscriptWorkflow.getCaptions": () => ({
        media: [videoWith({ transcript: captions })],
      }),
      "youtubeTranscriptWorkflow.getMetadata": async () => ({
        title: "Fresh title",
        description: "Fresh description",
        media: [videoWith({ duration: 60 })],
      }),
      "youtubeTranscriptWorkflow.summarizeTranscript": {
        summary: "Written summary",
      },
      "sharingRuntimeWorkflow.saveContentEntity": { isNew: false },
      "pageInteractionsRuntimeWorkflow.failureInbox.clearAsyncIngestionFailure":
        undefined,
      "pageInteractionsRuntimeWorkflow.failureInbox.recordAsyncIngestionFailure":
        undefined,
      recordSummaryAiConnectionUnavailable: undefined,
      ...answers,
    },
  });
  const recorded = world.deps as LogicDeps & LogicDeps["ports"];
  // The Logic spreads its dependencies, so the test names each of them.
  const logic = new EnrichYoutubeContentLogic({
    storage: recorded.storage,
    services: recorded.services,
    imageAnalysisWorkflow: recorded.imageAnalysisWorkflow,
    youtubeTranscriptWorkflow: recorded.youtubeTranscriptWorkflow,
    sharingRuntimeWorkflow: recorded.sharingRuntimeWorkflow,
    pageInteractionsRuntimeWorkflow: recorded.pageInteractionsRuntimeWorkflow,
    ports: {
      recordSummaryAiConnectionUnavailable:
        recorded.recordSummaryAiConnectionUnavailable,
    },
  } as unknown as LogicDeps);
  return { ...world, logic };
}

const enrich = async (
  { logic }: ReturnType<typeof createWorld>,
  payload: Partial<Parameters<typeof logic.execute>[0]> = {},
) =>
  settleEnrichment(
    await logic.execute(
      {
        entity_id: " youtube-row ",
        processingRequestId: "request-1",
        ...payload,
      },
      { userId: "reader" } as never,
    ),
  );

const refuse = (message: string) => async () => {
  throw new Error(message);
};

const patchesOf = ({ inputs }: ReturnType<typeof createWorld>) =>
  inputs("storage.pageInteractions.patchContentEntityMetadata").map(
    (input) => (input as { patch: Record<string, unknown> }).patch,
  );

const contextsOf = ({ calls }: ReturnType<typeof createWorld>) =>
  calls
    .filter(({ path }) => path === "services.backendSentry.captureException")
    .map(({ args }) => (args[1] as { context: string }).context);

it("adds the captions, the metadata, the thumbnail text and the summary", async () => {
  const world = createWorld();

  const result = await enrich(world, { waitForEnrichment: true });

  const [required, summary] = patchesOf(world);
  expect(required).toMatchInlineSnapshot(`
    {
      "channel_id": "channel-1",
      "channel_title": " Channel ",
      "description": "Fresh description",
      "media": [
        {
          "duration": 60,
          "original_url": "https://video.example/one.mp4",
          "summary": undefined,
          "summary_data": undefined,
          "thumbnail": {
            "asset_id": "thumbnail-1",
            "description": "A thumbnail",
            "original_url": "https://img.example/1.jpg",
            "type": "image",
          },
          "transcript": {
            "en": [
              {
                "duration": 2,
                "offset": 1,
                "text": "Hello",
              },
            ],
          },
          "type": "video",
        },
      ],
      "title": "Fresh title",
    }
  `);
  // The first write has all paid results. The second one adds the summary.
  expect(summary).toMatchInlineSnapshot(`
    {
      "media": [
        {
          "duration": 60,
          "original_url": "https://video.example/one.mp4",
          "summary": {
            "en": "Written summary",
          },
          "summary_data": undefined,
          "thumbnail": {
            "asset_id": "thumbnail-1",
            "description": "A thumbnail",
            "original_url": "https://img.example/1.jpg",
            "type": "image",
          },
          "transcript": {
            "en": [
              {
                "duration": 2,
                "offset": 1,
                "text": "Hello",
              },
            ],
          },
          "type": "video",
        },
      ],
    }
  `);
  const done = { success: true, updated: true, message: undefined };
  const entity = {
    ...required,
    status: "enrichment-done",
    id: "youtube-row",
    type: "youtube",
    external_id: "video-1",
  };
  const [summaryVideo] = (summary?.media ?? []) as object[];
  expect(result).toEqual({
    required: {
      ...done,
      entity: { ...entity, media: [{ ...summaryVideo, summary: undefined }] },
    },
    background: { ...done, entity: { ...entity, media: [summaryVideo] } },
  });
  expect(world.inputs("youtubeTranscriptWorkflow.summarizeTranscript"))
    .toMatchInlineSnapshot(`
    [
      {
        "description": "Fresh description",
        "entityId": "youtube-row",
        "onSummaryError": "[function]",
        "transcript": [
          {
            "duration": 2,
            "offset": 1,
            "start": 1,
            "text": "Hello",
          },
        ],
        "userId": "reader",
        "youtubeId": "video-1",
      },
    ]
  `);
  expect(world.inputs("sharingRuntimeWorkflow.saveContentEntity"))
    .toMatchInlineSnapshot(`
    [
      {
        "data": {
          "avatar": [
            {
              "url": "https://img.example/large.jpg",
              "width": 9,
            },
          ],
          "external_id": "channel-1",
          "title": "Channel",
          "type": "youtubeChannel",
          "url": "https://www.youtube.com/channel/channel-1",
        },
        "skipBilling": true,
        "skipUserLibrary": true,
      },
      {
        "data": {
          "external_id": "channel-1",
          "title": "Channel",
          "type": "youtubeChannel",
          "url": "https://www.youtube.com/channel/channel-1",
        },
        "skipBilling": true,
        "skipUserLibrary": true,
      },
    ]
  `);
  expect(world.names()).toMatchInlineSnapshot(`
    [
      "storage.youtube.getContentEntity",
      "youtubeTranscriptWorkflow.hydrateStoredTranscript",
      "youtubeTranscriptWorkflow.getCaptions",
      "services.youtubeTranscripts.fetchVideoInfo",
      "youtubeTranscriptWorkflow.getMetadata",
      "imageAnalysisWorkflow.analyzeRemoteImageForIndexing",
      "storage.pageInteractions.getContentEntityByExternalId",
      "sharingRuntimeWorkflow.saveContentEntity",
      "storage.pageInteractions.patchContentEntityMetadata",
      "storage.pageInteractions.setContentEntityMetadataStatus",
      "pageInteractionsRuntimeWorkflow.failureInbox.clearAsyncIngestionFailure",
      "storage.pageInteractions.getContentEntityByExternalId",
      "sharingRuntimeWorkflow.saveContentEntity",
      "youtubeTranscriptWorkflow.summarizeTranscript",
      "storage.pageInteractions.patchContentEntityMetadata",
    ]
  `);
});

it("keeps a complete video and marks it as done", async () => {
  const open = createWorld({
    "storage.youtube.getContentEntity": completeRow({ type: "youtubeShorts" }),
  });
  const done = createWorld({
    "storage.youtube.getContentEntity": completeRow({
      lifecycle_status: "enrichment-done",
    }),
    "storage.pageInteractions.getContentEntityByExternalId": {
      type: "youtubeChannel",
    },
  });

  expect(await enrich(open, { waitForEnrichment: true })).toMatchObject({
    background: {
      updated: false,
      message: "No-op: youtube already enriched",
      entity: { id: "youtube-row", type: "youtubeShorts" },
    },
  });
  expect(patchesOf(open)).toEqual([]);
  expect(
    open.inputs("storage.pageInteractions.setContentEntityMetadataStatus"),
  ).toEqual([{ contentEntityId: "youtube-row", status: "enrichment-done" }]);

  await enrich(done);
  expect(done.names()).toEqual([
    "storage.youtube.getContentEntity",
    "youtubeTranscriptWorkflow.hydrateStoredTranscript",
    "storage.pageInteractions.getContentEntityByExternalId",
    "pageInteractionsRuntimeWorkflow.failureInbox.clearAsyncIngestionFailure",
  ]);
});

it("restores a video that was removed during the work", async () => {
  const world = createWorld({
    "storage.youtube.getContentEntity": completeRow({
      metadata: {
        ...completeRow().metadata,
        status: "old",
        media: [videoWith({ transcript: captions, summary: { en: "Stored" } })],
      },
    }),
    "storage.pageInteractions.patchContentEntityMetadata": refuse(
      "Content entity not found for id youtube-row",
    ),
  });

  await enrich(world);

  expect(
    world.inputs("storage.youtube.upsertVideoContentEntity"),
  ).toMatchObject([
    {
      id: "youtube-row",
      type: "youtube",
      externalId: "video-1",
      lifecycleStatus: "enrichment-done",
      metadata: { title: "Fresh title" },
    },
  ]);
  expect(world.names()).not.toContain(
    "youtubeTranscriptWorkflow.summarizeTranscript",
  );
});

it("reports each failed step and still finishes the video", async () => {
  const world = createWorld({
    "services.youtubeTranscripts.fetchVideoInfo": refuse("video failed"),
    "youtubeTranscriptWorkflow.getMetadata": refuse("metadata failed"),
    "imageAnalysisWorkflow.analyzeRemoteImageForIndexing":
      refuse("thumbnail failed"),
    "youtubeTranscriptWorkflow.summarizeTranscript": async ({
      onSummaryError,
    }: {
      onSummaryError: (error: Error) => Promise<void>;
    }) => {
      await onSummaryError(new Error("no connection"));
      throw new Error("summary failed");
    },
  });

  const result = await enrich(world, { waitForEnrichment: true });

  expect(contextsOf(world)).toEqual([
    "youtube-enrichment:fetch-video-info",
    "youtube-enrichment:hydrate-transcript-metadata",
    "youtube-enrichment:analyze-thumbnail",
    "youtube-enrichment:generate-summary",
  ]);
  expect({ ...result.required, entity: undefined }).toMatchInlineSnapshot(`
    {
      "entity": undefined,
      "message": "Failed to analyze YouTube thumbnail: thumbnail failed",
      "recoverableError": {
        "message": "Failed to analyze YouTube thumbnail: thumbnail failed",
        "stage": "youtube-thumbnail-analysis",
      },
      "success": true,
      "updated": true,
    }
  `);
  expect(world.inputs("recordSummaryAiConnectionUnavailable")).toMatchObject([
    { requestId: "request-1", contentEntityId: "youtube-row" },
  ]);
  expect(patchesOf(world)).toHaveLength(1);
});

it.each([
  { name: "no captions", transcript: undefined, summary: "Fresh description" },
  {
    name: "no speech",
    transcript: { en: buildYoutubeNoSpeechTranscriptSegments() },
    summary: "Fresh description",
  },
])("uses the description as the summary with $name", async (testCase) => {
  const world = createWorld({
    "youtubeTranscriptWorkflow.getCaptions": () =>
      testCase.transcript
        ? { media: [videoWith({ transcript: testCase.transcript })] }
        : {},
  });

  await enrich(world);

  expect(patchesOf(world).at(-1)?.media).toMatchObject([
    { summary: { en: testCase.summary } },
  ]);
  expect(world.names()).not.toContain(
    "youtubeTranscriptWorkflow.summarizeTranscript",
  );
});

it("records a failure that stops the work", async () => {
  const world = createWorld({
    "youtubeTranscriptWorkflow.getCaptions": refuse("captions failed"),
  });

  await expect(enrich(world)).rejects.toThrow("captions failed");

  expect(contextsOf(world)).toEqual([
    "youtube-enrichment:enrich-youtube-content",
  ]);
  expect(
    world.inputs(
      "pageInteractionsRuntimeWorkflow.failureInbox.recordAsyncIngestionFailure",
    ),
  ).toEqual([
    {
      entityId: "youtube-row",
      failureCode: "youtube-enrich-failed",
      failureMessage: "captions failed",
    },
  ]);
});

it("does nothing without a video", async () => {
  const world = createWorld({
    "storage.youtube.getContentEntity": row(undefined, { external_id: " " }),
  });

  expect([
    (await enrich(world, { entity_id: "" })).background.message,
    (await enrich(world)).background.message,
  ]).toEqual(["No-op: missing entity_id", "No-op: YouTube entity not found"]);
});

const PATCH = "storage.pageInteractions.patchContentEntityMetadata";
const RECORD =
  "pageInteractionsRuntimeWorkflow.failureInbox.recordAsyncIngestionFailure";
const paidVideo = {
  transcript: captions,
  thumbnail: { description: "A thumbnail" },
};

/** Runs the video as a save does, and waits for both of its parts. */
async function enrichInParts({ logic }: ReturnType<typeof createWorld>) {
  const result = await logic.execute(
    { entity_id: "youtube-row", waitForEnrichment: true },
    { userId: "reader" } as never,
  );
  if (!("requiredResult" in result)) throw new Error("One part only");
  return Promise.allSettled([result.requiredResult, result.backgroundResult]);
}

it("stores the paid thumbnail text without a summary", async () => {
  const world = createWorld({
    "youtubeTranscriptWorkflow.summarizeTranscript": refuse("summary failed"),
  });

  await enrichInParts(world);

  expect(patchesOf(world)).toMatchObject([{ media: [paidVideo] }]);
});

it("stores paid results after a short failure of the database", async () => {
  const world = createWorld({ [PATCH]: failOnce() });

  const [required] = await enrichInParts(world);

  expect(required).toMatchObject({ status: "fulfilled" });
  expect(world.inputs("youtubeTranscriptWorkflow.getCaptions")).toHaveLength(1);
});

it("keeps the paid results when the channel cannot be saved", async () => {
  const world = createWorld({
    "sharingRuntimeWorkflow.saveContentEntity": refuse("no channel"),
  });

  expect(await enrichInParts(world)).toMatchObject(FAILED_ONCE);

  expect(patchesOf(world)).toMatchObject([{ media: [paidVideo] }]);
  // A later run saves the channel, so the video is not done.
  expect(
    world.inputs("storage.pageInteractions.setContentEntityMetadataStatus"),
  ).toEqual([]);
  expect(contextsOf(world)).toEqual([
    "youtube-enrichment:enrich-youtube-content",
  ]);
});

it("records a video that cannot be stored one time", async () => {
  const world = createWorld({
    [PATCH]: refuse("no database"),
    [RECORD]: refuse("no inbox"),
  });

  const [required, background] = await enrichInParts(world);

  expect([required, background]).toMatchObject(FAILED_ONCE);
  expect(required).toMatchObject({ reason: { message: "no database" } });
  expect(world.inputs(RECORD)).toHaveLength(1);
  expect(contextsOf(world)).toEqual([
    "youtube-enrichment:enrich-youtube-content",
  ]);
});
