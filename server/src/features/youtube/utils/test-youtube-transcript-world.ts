// The video information, the captions and the channel are captured answers of
// the YouTube provider.
import { Effect } from "effect";
import {
  createRecordedDeps,
  type RecordedCall,
} from "../../social-content/utils/test-recorded-deps";
import {
  loadYoutubeChannelAboutFixture,
  loadYoutubeTweetReferenceFixture,
} from "../testing/fixtures";
import { YoutubeTranscriptDataLogic } from "../logic/youtube-transcript-data-logic";

const fixture = loadYoutubeTweetReferenceFixture();
export const { videoId } = fixture;
export const videoInfo = {
  ...fixture.videoInfo,
  description: "A description",
  channel_thumbnail: [
    { url: "https://yt3.example/small.jpg", width: 88, height: 88 },
    { url: " https://yt3.example/large.jpg ", width: 900, height: 900 },
  ],
};
export const captions = fixture.transcriptSegments.slice(0, 2);
export const noCaptions = new Error("no captions");

export function createYoutubeTranscriptWorld(
  answers: Record<string, unknown> = {},
) {
  const events: RecordedCall[] = [];
  const world = createRecordedDeps({
    events,
    answers: {
      "storage.contentBodies.hydrateBodiesEffect": (body: unknown) =>
        Effect.succeed(body),
      "storage.pageInteractions.getYoutubeTranscriptByExternalId": null,
      "storage.youtube.hasImageAsset": false,
      "storage.youtube.uploadImageAsset": undefined,
      "services.logger.error": undefined,
      "services.backendSentry.captureException": undefined,
      "services.youtube.fetchChannelAvatar": Effect.succeed({
        bytes: "avatar",
        contentType: "image/jpeg",
      }),
      "services.youtubeChannels.fetchChannelInfo": Effect.promise(
        async () => loadYoutubeChannelAboutFixture().channelInfo,
      ),
      "services.youtubeTranscripts.fetchVideoInfo": Effect.promise(
        async () => videoInfo,
      ),
      "services.youtubeTranscripts.fetchTranscript": Effect.promise(
        async () => captions,
      ),
      "services.youtubeTranscripts.fetchAudio": Effect.succeed({
        url: "https://audio.example/stream",
        durationSeconds: 60,
      }),
      uploadRemoteImageWithRailwayFallback: undefined,
      transcribeMediaUrlCandidatesWithBilling: async (input: {
        mapResult: (value: unknown) => unknown;
      }) => ({
        status: "success",
        mappedResult: input.mapResult({
          transcription_info: { language: "English" },
          segments: [{ text: "Heard", start: 1, end: 3 }],
        }),
      }),
      isMissingCaptionError: (error: unknown) => error === noCaptions,
      ...answers,
    },
  });
  return { ...world, logic: new YoutubeTranscriptDataLogic(world.deps) };
}

export const refuse = (error: string | Error) => async () => {
  throw typeof error === "string" ? new Error(error) : error;
};

export const contextsOf = ({
  calls,
}: ReturnType<typeof createYoutubeTranscriptWorld>) =>
  calls
    .filter(({ path }) => path === "services.backendSentry.captureException")
    .map(({ args }) => (args[1] as { context: string }).context);
