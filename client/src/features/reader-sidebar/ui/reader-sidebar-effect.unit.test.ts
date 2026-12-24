// @vitest-environment happy-dom
import { describe, expect, it, vi, onTestFinished } from "vitest";
import secondVideo from "../../../../../server/database/seed/object-storage/content-bodies/e14d0c95-0ee3-5ab9-876a-d4eec762f448/transcript/3980c1809f9fe77f32aa3f0c7f9e77c446d82c41fa9e5eba94bbb1003085a811.json";
import youtubeTranscriptJson from "../../../../../server/database/seed/object-storage/content-bodies/05748175-a66b-5466-953d-69a9803c324f/transcript/da9f6b5454a8c616a34752d7f60090f3579dd0ca92005b72b469d41385ca2ddf.json";
import { YoutubeTranscriptBackgroundLogic } from "@/features/youtube/logic/youtube-transcript-background-logic";
import type { FetchTranscriptResult } from "@/features/youtube/logic/types";
import { setupGlobalUILogicTest } from "@/features/global-ui-state/ui/test-fixtures/global-ui-harness";
import {
  TWEET_URL,
  YOUTUBE_ENTITY,
  YOUTUBE_URL,
  YOUTUBE_VIDEO_ID,
  youtubeResult,
} from "./test-reader-sidebar-fixtures";
import {
  createReaderSidebar,
  jobStatus,
  waitUntil,
} from "./test-reader-sidebar";

const YOUTUBE_TRANSCRIPT = youtubeTranscriptJson.en;
// Second seeded YouTube video from landing-demo-diverse-library.sql.
const SECOND_VIDEO_ID = "K_i1TUp0xrM";

async function openReader() {
  const callFunction = vi.fn();
  const youtube = new YoutubeTranscriptBackgroundLogic({
    services: { cloudFunctions: { callFunction } },
  } as never);
  await youtube.initialize();
  onTestFinished(() => youtube.cleanup());
  const { globalLogic } = await setupGlobalUILogicTest();
  const sidebar = createReaderSidebar({
    globalLogic,
    readerContent: {
      type: "youtube-transcript",
      videoId: YOUTUBE_VIDEO_ID,
      sourceUrl: YOUTUBE_URL,
    },
    youtubeTranscripts: {
      events: youtube.events,
      fetchTranscript: youtube.fetchTranscript.bind(youtube),
      generateTranscriptFromAudio:
        youtube.generateTranscriptFromAudio.bind(youtube),
      setPagePlaybackRate: youtube.setPagePlaybackRate.bind(youtube),
    },
  });
  return { ...sidebar, globalLogic, callFunction };
}

describe("ReaderSidebarLogic Effect reads and Rule W writes", () => {
  it("discards late transcript results when the reader closes during load", async () => {
    const pending = Promise.withResolvers<FetchTranscriptResult>();
    const sidebar = await openReader();
    sidebar.callFunction.mockReturnValue(pending.promise);

    const init = sidebar.logic.initialize();
    await waitUntil(() => sidebar.callFunction.mock.calls.length === 1);

    await sidebar.logic.cleanup();
    pending.resolve(youtubeResult(YOUTUBE_TRANSCRIPT));
    await init.catch(() => undefined);

    expect(sidebar.globalLogic.state.contentEntities).toEqual({});
    expect(sidebar.eventsOfType("contentViewerEntityUpdated")).toEqual([]);
  });

  it("keeps the latest video transcript when an earlier video resolves late", async () => {
    const first = Promise.withResolvers<FetchTranscriptResult>();
    const second = Promise.withResolvers<FetchTranscriptResult>();
    const sidebar = await openReader();
    sidebar.callFunction
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);

    const init = sidebar.logic.initialize();
    await waitUntil(() => sidebar.callFunction.mock.calls.length === 1);

    const secondEntity = {
      ...YOUTUBE_ENTITY,
      id: "e14d0c95-0ee3-5ab9-876a-d4eec762f448",
      external_id: SECOND_VIDEO_ID,
      url: `https://www.youtube.com/watch?v=${SECOND_VIDEO_ID}`,
    };
    const secondTranscript = secondVideo.en;
    sidebar.events.emitDetached({
      type: "updateReaderSidebarContent",
      readerContent: {
        type: "youtube-transcript",
        videoId: SECOND_VIDEO_ID,
        sourceUrl: secondEntity.url,
      },
    });

    await waitUntil(() => sidebar.callFunction.mock.calls.length === 2);
    second.resolve({
      ...youtubeResult(secondTranscript),
      entityId: secondEntity.id,
      entity: secondEntity,
    });
    await waitUntil(() => sidebar.logic.state.showTranscript === "success");

    first.resolve(youtubeResult(YOUTUBE_TRANSCRIPT));
    await init;
    await Promise.resolve();

    expect(sidebar.logic.state.showTranscript).toBe("success");
    expect(sidebar.globalLogic.state.currentContentEntity).toBe(
      secondEntity.id,
    );
    expect(
      sidebar.logic.state.transcript?.map((s) => s.text).join(" "),
    ).toContain(secondTranscript[0].text);
  });

  it("suppresses late errors from an earlier video after switching", async () => {
    const first = Promise.withResolvers<FetchTranscriptResult>();
    const sidebar = await openReader();
    sidebar.callFunction
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce(youtubeResult([YOUTUBE_TRANSCRIPT[0]]));

    const init = sidebar.logic.initialize();
    await waitUntil(() => sidebar.callFunction.mock.calls.length === 1);

    sidebar.events.emitDetached({
      type: "updateReaderSidebarContent",
      readerContent: {
        type: "youtube-transcript",
        videoId: SECOND_VIDEO_ID,
        sourceUrl: `https://www.youtube.com/watch?v=${SECOND_VIDEO_ID}`,
      },
    });
    await waitUntil(() => sidebar.logic.state.showTranscript === "success");

    first.reject(new Error("Stale transcript error"));
    await init;
    await Promise.resolve();

    expect(sidebar.logic.state.showTranscript).toBe("success");
    expect(sidebar.logic.state.error).toBeNull();
  });

  it("finishes Rule W audio transcript generation even after the reader closes", async () => {
    const pendingGeneration = Promise.withResolvers<FetchTranscriptResult>();
    const sidebar = await openReader();
    sidebar.callFunction.mockResolvedValue({
      ...youtubeResult(YOUTUBE_TRANSCRIPT),
      transcript: [],
      transcriptStatus: "unavailable",
    });
    await sidebar.logic.initialize();
    sidebar.callFunction.mockReturnValueOnce(pendingGeneration.promise);

    const generatePromise = sidebar.logic.generateTranscriptFromAudio();
    await sidebar.logic.cleanup();

    pendingGeneration.reject(new Error("Transcription backend failed"));
    await generatePromise;

    expect(sidebar.capturedErrors).toMatchObject([
      {
        type: "captureError",
        options: {
          context: "reader-sidebar:generate-transcript-from-audio",
          errorClass: "red",
        },
      },
    ]);
  });

  it("finishes Rule W clipboard copy after the reader closes", async () => {
    const pendingCopy = Promise.withResolvers<void>();
    const sidebar = await openReader();
    sidebar.callFunction.mockResolvedValue(youtubeResult(YOUTUBE_TRANSCRIPT));
    await sidebar.logic.initialize();

    const written: string[] = [];
    sidebar.browserClipboard.writeText.mockImplementation(async (text) => {
      await pendingCopy.promise;
      written.push(text);
    });

    const copyPromise = sidebar.logic.copyReaderContent("markdown");
    await sidebar.logic.cleanup();
    pendingCopy.resolve();
    await copyPromise;

    expect(written).toHaveLength(1);
    expect(written[0]).toContain(YOUTUBE_TRANSCRIPT[0].text);
  });

  it("adds each reference when a second request starts during the first", async () => {
    const sidebar = await openReader();
    sidebar.callFunction.mockResolvedValue(youtubeResult(YOUTUBE_TRANSCRIPT));
    await sidebar.logic.initialize();
    const [first, second] = sidebar.logic.state.transcript!;

    await Promise.all([
      sidebar.logic.addTranscriptSegmentsAsReferences([first]),
      sidebar.logic.addTranscriptSegmentsAsReferences([second]),
    ]);

    const texts = Object.values(sidebar.globalLogic.state.contentEntities).map(
      (entity) => ("text" in entity ? entity.text : null),
    );
    expect(texts).toEqual(expect.arrayContaining([first.text, second.text]));
    expect(sidebar.eventsOfType("editorCommandRequested")).toHaveLength(2);
  });

  it("ends the transcription job watch when the reader closes", async () => {
    const sidebar = createReaderSidebar({
      readerContent: { type: "twitter-video-transcript", sourceUrl: TWEET_URL },
    });
    sidebar.job.activeJobId = "job-1";
    sidebar.job.status = jobStatus("job-1");
    const init = sidebar.logic.initialize();
    const { getContentProcessingJobStatus } = sidebar.pageInteractions;
    await waitUntil(() => getContentProcessingJobStatus.mock.calls.length > 0);

    await sidebar.logic.cleanup();
    await init.catch(() => undefined);
    await sidebar.pageInteractionEvents.emit({
      type: "contentProcessingTranscriptionProgressChanged",
      subscriptionId: sidebar.lastSubscriptionId() ?? "",
      jobId: "job-1",
    });

    expect(getContentProcessingJobStatus).toHaveBeenCalledTimes(1);
    expect(
      sidebar.pageInteractions.unsubscribeFromContentProcessingRealtime,
    ).toHaveBeenCalledWith({ subscriptionId: sidebar.lastSubscriptionId() });
    expect(sidebar.logic.state.error).toBeNull();
    expect(sidebar.capturedErrors).toEqual([]);
  });

  it.each(["time read", "seek"])(
    "shows and captures an error that the player throws during a %s",
    async (action) => {
      const error = new Error("The player is gone");
      const throwError = () => {
        throw error;
      };
      const sidebar = await openReader();
      sidebar.callFunction.mockResolvedValue(youtubeResult(YOUTUBE_TRANSCRIPT));
      sidebar.video.findFirstVideoPlayer.mockResolvedValue({
        getCurrentTime: action === "time read" ? throwError : () => 0,
        setCurrentTime: throwError,
      } as never);

      await sidebar.logic.initialize();
      if (action === "seek") {
        sidebar.logic.handleSegmentClick(sidebar.logic.state.transcript![1]);
      }

      await waitUntil(() => sidebar.capturedErrors.length > 0);
      expect(sidebar.capturedErrors).toEqual([
        expect.objectContaining({
          type: "captureError",
          error,
          options: {
            context: "reader-sidebar:video-player",
            errorClass: "yellow",
          },
        }),
      ]);
      await sidebar.logic.cleanup();
    },
  );

  it.each(["close", "switch"])(
    "discards a pending seek on %s",
    async (action) => {
      const pendingPlayer = Promise.withResolvers<{
        getCurrentTime: () => number;
        setCurrentTime: (seconds: number) => void;
      } | null>();
      const sidebar = await openReader();
      sidebar.callFunction.mockResolvedValue(youtubeResult(YOUTUBE_TRANSCRIPT));
      sidebar.video.findFirstVideoPlayer.mockReturnValue(
        pendingPlayer.promise as never,
      );
      await sidebar.logic.initialize();

      const setCurrentTime = vi.fn();
      sidebar.logic.handleSegmentClick(sidebar.logic.state.transcript![1]);
      if (action === "close") await sidebar.logic.cleanup();
      else
        await sidebar.events.emit({
          type: "updateReaderSidebarContent",
          readerContent: {
            type: "text",
            title: YOUTUBE_ENTITY.title,
            text: YOUTUBE_TRANSCRIPT[0].text,
          },
        });

      pendingPlayer.resolve({
        getCurrentTime: () => 42,
        setCurrentTime,
      });
      await new Promise<void>((resolve) => setTimeout(resolve, 0));

      expect(setCurrentTime).not.toHaveBeenCalled();
    },
  );
});
