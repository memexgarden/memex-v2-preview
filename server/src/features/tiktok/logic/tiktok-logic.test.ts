import { expect, it } from "vitest";
import type { MediaTranscriptionResponse } from "../../media-transcription/types";
import { attempt } from "../../core/utils/attempt";
import { createRecordedDeps } from "../../social-content/utils/test-recorded-deps";
import {
  failOnce,
  FAILED_ONCE,
  PATCH,
  refuse,
  REPORT,
} from "../../social-content/utils/test-enrichment-workflow";
import { TiktokLogic } from "./tiktok-logic";
import { TiktokVideoFetchLogic } from "./tiktok-video-fetch-logic";

type LogicDeps = ConstructorParameters<typeof TiktokLogic>[0];
type FetchDeps = ConstructorParameters<typeof TiktokVideoFetchLogic>[0];
type RecordedDeps = LogicDeps &
  Pick<FetchDeps, "services"> & {
    transcribeMediaUrl(input: unknown): Promise<MediaTranscriptionResponse>;
  };

const CHECK_ASSET = "socialProfileAssetsWorkflow.hasStoredImageAssetPath";
const SUMMARIES = "videoSummaryWorkflow.enrichVideoMediaSummaries";

function createWorld(answers: Record<string, unknown> = {}) {
  const world = createRecordedDeps({
    answers: {
      "storage.tiktok.getContentEntity": {
        id: "row-1",
        type: "tiktok",
        external_id: "123",
        user_id: null,
        metadata: {},
      },
      "storage.tiktok.uploadImageAsset": undefined,
      [PATCH]: undefined,
      [REPORT]: undefined,
      "services.logger.error": undefined,
      "services.tiktok.fetchPostDetail": {
        itemInfo: {
          itemStruct: {
            desc: "A video",
            author: { id: "author", uniqueId: "author", nickname: "Author" },
            music: { playUrl: "https://audio.example/1.mp3" },
            video: {
              playAddr: "https://video.example/1.mp4",
              originCover: "https://img.example/1.jpg",
              subtitleInfos: [
                {
                  LanguageCodeName: "eng-US",
                  Url: "https://video.example/1.vtt",
                },
              ],
            },
          },
        },
      },
      "services.tiktok.fetchRemoteAsset": {
        bytes: new Uint8Array(),
        contentType: "image/jpeg",
      },
      "services.tiktok.fetchSubtitle":
        "WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nFrom the subtitles",
      transcribeMediaUrl: {
        transcription_info: { language: "en" },
        segments: [{ text: "Hello", start: 0, end: 1 }],
      },
      "imageAnalysisWorkflow.analyzeRemoteImageForIndexing":
        "A paid description",
      "videoSummaryWorkflow.hasMissingVideoMediaSummaries": true,
      [SUMMARIES]: ({ media }: { media: object[] }) => ({
        media: media.map((entry) => ({
          ...entry,
          summary: { en: "A paid summary" },
        })),
        updated: true,
        missingSummaries: false,
      }),
      "contentBillingWorkflow.resolveBillingUserIdForEntity": "reader",
      [CHECK_ASSET]: false,
      "socialProfileAssetsWorkflow.buildUnavatarUrl":
        "https://unavatar.example/author",
      "socialProfileAssetsWorkflow.uploadRemoteProfileImageAssetFromSources":
        undefined,
      ...answers,
    },
  });
  const recorded = world.deps as RecordedDeps;
  const videoFetch = new TiktokVideoFetchLogic({
    services: recorded.services,
    transcribeMediaUrl: (input) =>
      attempt(async () => recorded.transcribeMediaUrl(input)),
  });
  const logic = new TiktokLogic({
    storage: recorded.storage,
    services: recorded.services,
    imageAnalysisWorkflow: recorded.imageAnalysisWorkflow,
    videoSummaryWorkflow: recorded.videoSummaryWorkflow,
    contentSummaryWorkflow: recorded.contentSummaryWorkflow,
    contentBillingWorkflow: recorded.contentBillingWorkflow,
    contentProcessingWorkflow: recorded.contentProcessingWorkflow,
    socialProfileAssetsWorkflow: recorded.socialProfileAssetsWorkflow,
    fetchVideoCoreData: (videoId, options) =>
      videoFetch.getTiktokVideoCoreData(videoId, options),
    selfHosted: false,
  });
  return {
    ...world,
    patches: () =>
      world
        .inputs(PATCH)
        .map((input) => (input as { patch: Record<string, unknown> }).patch),
    reports: () =>
      world.calls
        .filter(({ path }) => path === REPORT)
        .map(({ args }) => (args[1] as { context: string }).context),
    async enrich() {
      const result = await logic.enrichTiktokContent(
        { entity_id: "row-1", waitForEnrichment: true },
        "reader",
      );
      if (!("requiredResult" in result)) {
        return Promise.allSettled([result]);
      }
      return Promise.allSettled([
        result.requiredResult,
        result.backgroundResult,
      ]);
    },
  };
}

it("stores the transcript and the image text, then the summary", async () => {
  const world = createWorld();

  const [required, background] = await world.enrich();

  expect(required).toMatchObject({ value: { success: true, updated: true } });
  expect(background).toMatchObject({
    value: { success: true, updated: true, message: undefined },
  });
  expect(world.inputs("transcribeMediaUrl")).toEqual([
    {
      url: "https://audio.example/1.mp3",
      billing: { userId: "reader", action: "tiktok_video_transcription" },
    },
  ]);
  const video = {
    transcript: { en: [{ text: "Hello" }] },
    thumbnail: { description: "A paid description" },
  };
  expect(world.patches()).toMatchObject([
    { description: "A video", author: { id: "author" }, media: [video] },
    { media: [{ ...video, summary: { en: "A paid summary" } }] },
  ]);
  expect(world.inputs("storage.tiktok.uploadImageAsset")).toHaveLength(1);
  expect(world.reports()).toEqual([]);
});

it("uses the subtitles when both transcriptions fail", async () => {
  const world = createWorld({ transcribeMediaUrl: refuse("no audio") });

  await world.enrich();

  expect(world.inputs("transcribeMediaUrl")).toHaveLength(2);
  expect(world.patches()[0]).toMatchObject({
    media: [{ transcript: { en: [{ text: "From the subtitles" }] } }],
  });
});

it("stores paid results after a short failure of the database", async () => {
  const world = createWorld({ [PATCH]: failOnce() });

  const [required] = await world.enrich();

  expect(required).toMatchObject({ status: "fulfilled" });
  expect(world.inputs("transcribeMediaUrl")).toHaveLength(1);
});

it("fails one time when the database stays away", async () => {
  const world = createWorld({ [PATCH]: refuse("no database") });

  expect(await world.enrich()).toMatchObject(FAILED_ONCE);
  expect(world.inputs(SUMMARIES)).toEqual([]);
});

it("keeps the paid summary when no image can be checked", async () => {
  const world = createWorld({ [CHECK_ASSET]: refuse("no asset check") });

  const [, background] = await world.enrich();

  expect(background).toMatchObject({ value: { success: true } });
  expect(world.patches().at(-1)).toMatchObject({
    media: [{ summary: { en: "A paid summary" } }],
  });
  expect(world.reports()).toEqual(["async-enrichment:tiktok:upload-image"]);
});
