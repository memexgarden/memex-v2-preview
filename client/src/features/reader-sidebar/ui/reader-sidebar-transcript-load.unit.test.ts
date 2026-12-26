// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished } from "vitest";
import {
  REEL_URL,
  TWEET_ENTITY_ID,
  TWEET_ID,
  TWEET_URL,
  YOUTUBE_ENTITY,
  YOUTUBE_URL,
  YOUTUBE_VIDEO_ID,
  reelWithVideoTranscript,
  tweetWithVideoTranscript,
  youtubeResult,
} from "./test-reader-sidebar-fixtures";
import instagramTranscriptJson from "../../../../../server/database/seed/object-storage/content-bodies/f7b5c5e9-9a24-576b-93b2-644bfb92af65/transcript/b28fd7bc460a05af2cb4aa7b4c4780dc0e04908e2336063439abb387c45d8bea.json";
import youtubeTranscriptJson from "../../../../../server/database/seed/object-storage/content-bodies/05748175-a66b-5466-953d-69a9803c324f/transcript/da9f6b5454a8c616a34752d7f60090f3579dd0ca92005b72b469d41385ca2ddf.json";
import {
  createReaderSidebar,
  jobStatus,
  waitUntil,
} from "./test-reader-sidebar";

const YOUTUBE_TRANSCRIPT = youtubeTranscriptJson.en;
const REEL_TRANSCRIPT = instagramTranscriptJson.en;

describe("ReaderSidebarLogic YouTube transcript", () => {
  it("loads, clusters and shows the YouTube transcript and caches its entity", async () => {
    const sidebar = createReaderSidebar({
      readerContent: {
        type: "youtube-transcript",
        videoId: YOUTUBE_VIDEO_ID,
        sourceUrl: YOUTUBE_URL,
      },
    });
    sidebar.youtubeTranscripts.fetchTranscript.mockResolvedValue(
      youtubeResult(YOUTUBE_TRANSCRIPT),
    );

    await sidebar.logic.initialize();

    expect(sidebar.youtubeTranscripts.fetchTranscript).toHaveBeenCalledWith(
      YOUTUBE_VIDEO_ID,
      "en",
    );
    const { state } = sidebar.logic;
    expect(state.showTranscript).toBe("success");
    expect(state.noCaptions).toBeNull();
    const shownText = state.transcript?.map((segment) => segment.text);
    expect(shownText?.join(" ")).toContain(YOUTUBE_TRANSCRIPT[0].text);
    expect(shownText?.join(" ")).toContain(YOUTUBE_TRANSCRIPT.at(-1)?.text);
    expect(state.transcript?.length).toBeGreaterThan(1);
    expect(typeof state.transcript?.[0].offset).toBe("string");
    expect(sidebar.globalState.contentEntities[YOUTUBE_ENTITY.id]).toBe(
      YOUTUBE_ENTITY,
    );
    expect(sidebar.globalState.currentContentEntity).toBe(YOUTUBE_ENTITY.id);
    expect(sidebar.eventsOfType("contentViewerEntityUpdated")).toEqual([
      { type: "contentViewerEntityUpdated", entity: YOUTUBE_ENTITY },
    ]);
  });

  it("offers audio transcription with its price when the video has no captions", async () => {
    const sidebar = createReaderSidebar({
      readerContent: { type: "youtube-transcript", videoId: YOUTUBE_VIDEO_ID },
    });
    sidebar.youtubeTranscripts.fetchTranscript.mockResolvedValue({
      ...youtubeResult(YOUTUBE_TRANSCRIPT),
      transcript: [],
      transcriptStatus: "unavailable",
    });

    await sidebar.logic.initialize();

    expect(sidebar.logic.state.showTranscript).toBe("success");
    expect(sidebar.logic.state.transcript).toEqual([]);
    expect(sidebar.logic.state.noCaptions?.costLabel).toMatch(/\/h$/);
  });

  it("shows an error when YouTube has no transcript", async () => {
    const sidebar = createReaderSidebar({
      readerContent: { type: "youtube-transcript", videoId: YOUTUBE_VIDEO_ID },
    });

    await sidebar.logic.initialize();

    expect(sidebar.logic.state.showTranscript).toBe("error");
    expect(sidebar.logic.state.error).toBe("No transcript available");
  });

  it("generates the transcript from audio without an RPC timeout and shows it", async () => {
    const sidebar = createReaderSidebar({
      readerContent: { type: "youtube-transcript", videoId: YOUTUBE_VIDEO_ID },
    });
    sidebar.youtubeTranscripts.fetchTranscript.mockResolvedValue({
      ...youtubeResult(YOUTUBE_TRANSCRIPT),
      transcript: [],
      transcriptStatus: "unavailable",
    });
    sidebar.youtubeTranscripts.generateTranscriptFromAudio.mockResolvedValue(
      youtubeResult(YOUTUBE_TRANSCRIPT),
    );
    await sidebar.logic.initialize();

    await sidebar.logic.generateTranscriptFromAudio();

    expect(
      sidebar.youtubeTranscripts.generateTranscriptFromAudio,
    ).toHaveBeenCalledWith(YOUTUBE_VIDEO_ID, "en", { timeoutMs: 0 });
    expect(sidebar.logic.state.generateTranscriptState).toBe("success");
    expect(sidebar.logic.state.noCaptions).toBeNull();
    expect(sidebar.logic.state.transcript?.length).toBeGreaterThan(0);
  });
});

describe("ReaderSidebarLogic reader content changes", () => {
  it("loads the transcript of another video when the reader content switches to it", async () => {
    // Another seeded YouTube video: landing-demo-diverse-library.sql.
    const otherVideoId = "K_i1TUp0xrM";
    const sidebar = createReaderSidebar({
      readerContent: { type: "youtube-transcript", videoId: YOUTUBE_VIDEO_ID },
    });
    sidebar.youtubeTranscripts.fetchTranscript.mockImplementation(
      async (videoId) =>
        videoId === YOUTUBE_VIDEO_ID ? youtubeResult(YOUTUBE_TRANSCRIPT) : null,
    );
    await sidebar.logic.initialize();
    expect(sidebar.logic.state.showTranscript).toBe("success");
    sidebar.logic.setSearchTerm("grocery");

    await sidebar.events.emit({
      type: "updateReaderSidebarContent",
      readerContent: { type: "youtube-transcript", videoId: otherVideoId },
    });

    expect(sidebar.youtubeTranscripts.fetchTranscript).toHaveBeenLastCalledWith(
      otherVideoId,
      "en",
    );
    expect(sidebar.logic.state.content).toEqual({
      type: "youtube-transcript",
      videoId: otherVideoId,
    });
    expect(sidebar.logic.state.searchTerm).toBe("");
    expect(sidebar.logic.state.transcript).toBeNull();
    expect(sidebar.logic.state.showTranscript).toBe("error");
  });

  it("shows the new text when text content with the same title changes", async () => {
    const title = "Mixing onion and garlic will…";
    const sidebar = createReaderSidebar({
      readerContent: { type: "text", title, text: REEL_TRANSCRIPT[0].text },
    });
    await sidebar.logic.initialize();
    sidebar.logic.setSearchTerm("onion");

    await sidebar.events.emit({
      type: "updateReaderSidebarContent",
      readerContent: { type: "text", title, text: YOUTUBE_TRANSCRIPT[0].text },
    });

    expect(sidebar.logic.state.content).toEqual({
      type: "text",
      title,
      text: YOUTUBE_TRANSCRIPT[0].text,
    });
    expect(sidebar.logic.state.searchTerm).toBe("");
    expect(sidebar.youtubeTranscripts.fetchTranscript).not.toHaveBeenCalled();
  });

  it("keeps the loaded transcript when the same video is announced again", async () => {
    const sidebar = createReaderSidebar({
      readerContent: { type: "youtube-transcript", videoId: YOUTUBE_VIDEO_ID },
    });
    sidebar.youtubeTranscripts.fetchTranscript.mockResolvedValue(
      youtubeResult(YOUTUBE_TRANSCRIPT),
    );
    await sidebar.logic.initialize();
    sidebar.logic.setSearchTerm("grocery");

    await sidebar.events.emit({
      type: "updateReaderSidebarContent",
      readerContent: { type: "youtube-transcript", videoId: YOUTUBE_VIDEO_ID },
    });

    expect(sidebar.youtubeTranscripts.fetchTranscript).toHaveBeenCalledTimes(1);
    expect(sidebar.logic.state.searchTerm).toBe("grocery");
    expect(sidebar.logic.state.showTranscript).toBe("success");
  });
});

describe("ReaderSidebarLogic post video transcript", () => {
  it("follows the transcription job of a saved tweet and shows the transcript so far, then the stored transcript", async () => {
    const sidebar = createReaderSidebar({
      readerContent: { type: "twitter-video-transcript", sourceUrl: TWEET_URL },
    });
    sidebar.job.activeJobId = "job-1";
    sidebar.job.status = jobStatus("job-1");
    sidebar.job.progress = {
      progressByMediaKey: {
        "0": {
          stage: "transcribing",
          completedChunks: 1,
          totalChunks: 3,
          mediaDurationMs: null,
        },
      },
      chunks: [
        {
          mediaKey: "0",
          chunkIndex: 0,
          startMs: 0,
          endMs: 17_440,
          segments: [{ start: 0, end: 17.44, text: REEL_TRANSCRIPT[0].text }],
        },
      ],
    };
    sidebar.job.entities = [tweetWithVideoTranscript(REEL_TRANSCRIPT)];

    const initialized = sidebar.logic.initialize();
    await waitUntil(() => sidebar.logic.state.transcript != null);

    expect(sidebar.pageInteractions.saveContentEntity).toHaveBeenCalledWith(
      {
        data: { type: "twitter", external_id: TWEET_ID },
        skipUserLibrary: true,
        waitForFetch: true,
      },
      { timeoutMs: 0 },
    );
    expect(
      sidebar.pageInteractions.getActiveContentProcessingJobIdForContentEntity
        .mock.calls[0]?.[0].contentEntityId,
    ).toBe(TWEET_ENTITY_ID);
    expect(
      sidebar.pageInteractions.subscribeToContentProcessingRealtime,
    ).toHaveBeenCalledWith(
      { subscriptionId: sidebar.lastSubscriptionId(), jobId: "job-1" },
      { signal: expect.any(AbortSignal) },
    );
    expect(sidebar.logic.state.transcription).toEqual({
      stage: "transcribing",
      completedChunks: 1,
      totalChunks: 3,
    });
    expect(sidebar.logic.state.showTranscript).toBe("success");
    expect(sidebar.logic.state.transcript).toEqual([
      { offset: 0, duration: 17.44, text: REEL_TRANSCRIPT[0].text },
    ]);

    sidebar.job.status = jobStatus("job-1", {
      enrichmentStatus: "completed",
      overallStatus: "completed",
    });
    await sidebar.pageInteractionEvents.emit({
      type: "contentProcessingRealtimeChanged",
      subscriptionId: sidebar.lastSubscriptionId() ?? "",
      jobId: "job-1",
      contentEntityId: TWEET_ENTITY_ID,
      fetchStatus: "completed",
      enrichmentStatus: "completed",
      indexingStatus: "pending",
    } as never);
    await initialized;

    expect(sidebar.pageInteractions.getContentEntities).toHaveBeenCalledWith({
      contentIds: [TWEET_ENTITY_ID],
      includeTranscript: true,
    });
    expect(
      sidebar.pageInteractions.unsubscribeFromContentProcessingRealtime,
    ).toHaveBeenCalledWith({ subscriptionId: sidebar.lastSubscriptionId() });
    expect(sidebar.logic.state.transcription).toBeNull();
    expect(sidebar.logic.state.showTranscript).toBe("success");
    expect(
      sidebar.logic.state.transcript?.map((segment) => segment.text),
    ).toEqual(REEL_TRANSCRIPT.map((segment) => segment.text));
    expect(sidebar.globalState.contentEntities[TWEET_ENTITY_ID]).toEqual(
      tweetWithVideoTranscript(REEL_TRANSCRIPT),
    );
    expect(
      sidebar
        .eventsOfType("contentViewerEntityUpdated")
        .map((event) => event.entity.id),
    ).toEqual([TWEET_ENTITY_ID]);
  });

  it("ignores realtime events of other subscriptions", async () => {
    const sidebar = createReaderSidebar({
      readerContent: { type: "twitter-video-transcript", sourceUrl: TWEET_URL },
    });
    sidebar.job.activeJobId = "job-1";
    sidebar.job.status = jobStatus("job-1");

    void sidebar.logic.initialize();
    await waitUntil(
      () =>
        sidebar.pageInteractions.getContentProcessingJobStatus.mock.calls
          .length === 1,
    );
    await sidebar.pageInteractionEvents.emit({
      type: "contentProcessingTranscriptionProgressChanged",
      subscriptionId: "another-subscription",
      jobId: "job-1",
    });
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(
      sidebar.pageInteractions.getContentProcessingJobStatus,
    ).toHaveBeenCalledTimes(1);
    sidebar.logic.disconnect();
  });

  it("shows a failed transcription job as the panel error", async () => {
    const sidebar = createReaderSidebar({
      readerContent: { type: "twitter-video-transcript", sourceUrl: TWEET_URL },
    });
    sidebar.job.activeJobId = "job-1";
    sidebar.job.status = jobStatus("job-1", {
      enrichmentStatus: "failed",
      overallStatus: "failed",
      error: "The video could not be downloaded",
    });

    await sidebar.logic.initialize();

    expect(sidebar.logic.state.showTranscript).toBe("error");
    expect(sidebar.logic.state.error).toBe("The video could not be downloaded");
    expect(sidebar.logic.state.transcription).toBeNull();
  });

  it("shows and reports a failed search for the video of a post", async () => {
    // Reddit's page gives the address of the post; this one is malformed.
    document.body.innerHTML =
      '<shreddit-post permalink="http://["><video></video></shreddit-post>';
    onTestFinished(() => document.body.replaceChildren());
    const sidebar = createReaderSidebar({
      readerContent: {
        type: "social-video-transcript",
        sourceUrl:
          "https://www.reddit.com/r/buildinpublic/comments/1sdq3e8/grew_my_saas_to_52kmonth_in_10_months_using/",
      },
    });

    await sidebar.logic.initialize();

    expect(sidebar.logic.state.showTranscript).toBe("error");
    expect(sidebar.logic.state.transcription).toBeNull();
    expect(sidebar.capturedErrors).toMatchObject([
      {
        type: "captureError",
        error: expect.any(TypeError),
        options: { context: "reader-sidebar:find-post-video" },
      },
    ]);
  });

  it("shows a failed post save in the panel and reports it", async () => {
    const sidebar = createReaderSidebar({
      readerContent: { type: "twitter-video-transcript", sourceUrl: TWEET_URL },
    });
    sidebar.job.activeJobId = "job-1";
    sidebar.job.status = jobStatus("job-1");

    const initialized = sidebar.logic.initialize();
    await waitUntil(
      () =>
        sidebar.pageInteractions.getContentProcessingJobStatus.mock.calls
          .length === 1,
    );
    sidebar.save.reject(new Error("Fetching the post failed"));
    await initialized;

    expect(sidebar.logic.state.showTranscript).toBe("error");
    expect(sidebar.logic.state.error).toBe("Fetching the post failed");
    expect(sidebar.capturedErrors).toMatchObject([
      {
        type: "captureError",
        options: { context: "reader-sidebar:save-post-for-transcript" },
      },
    ]);
    expect(sidebar.eventsOfType("showError")).toEqual([]);
    expect(
      sidebar.pageInteractions.unsubscribeFromContentProcessingRealtime,
    ).toHaveBeenCalledTimes(1);
  });

  it("shows the stored transcript of a saved social video post", async () => {
    const sidebar = createReaderSidebar({
      readerContent: { type: "social-video-transcript", sourceUrl: REEL_URL },
    });
    sidebar.save.resolve(reelWithVideoTranscript(REEL_TRANSCRIPT));

    await sidebar.logic.initialize();

    expect(sidebar.pageInteractions.saveContentEntity).toHaveBeenCalledWith(
      { data: { url: REEL_URL }, skipUserLibrary: true, waitForFetch: true },
      { timeoutMs: 0 },
    );
    expect(
      sidebar.pageInteractions.getActiveContentProcessingJobIdForContentEntity,
    ).not.toHaveBeenCalled();
    expect(sidebar.logic.state.showTranscript).toBe("success");
    expect(
      sidebar.logic.state.transcript?.map((segment) => segment.text),
    ).toEqual(REEL_TRANSCRIPT.map((segment) => segment.text));
  });

  it("shows that a saved social video post has no transcript", async () => {
    const sidebar = createReaderSidebar({
      readerContent: { type: "social-video-transcript", sourceUrl: REEL_URL },
    });
    // The saved reel has a video, but no transcript and no job.
    sidebar.save.resolve(reelWithVideoTranscript([]));

    await sidebar.logic.initialize();

    expect(sidebar.logic.state.showTranscript).toBe("error");
    expect(sidebar.logic.state.error).toBe("No transcript available");
    expect(sidebar.logic.state.transcript).toBeNull();
    expect(sidebar.logic.state.transcription).toBeNull();
  });

  it("follows the job of a saved social video post that still waits for its transcript", async () => {
    const sidebar = createReaderSidebar({
      readerContent: { type: "social-video-transcript", sourceUrl: REEL_URL },
    });
    const reel = reelWithVideoTranscript(REEL_TRANSCRIPT, "job-2");
    sidebar.save.resolve(reel);
    sidebar.job.status = jobStatus("job-2", { enrichmentStatus: "completed" });
    sidebar.job.entities = [reelWithVideoTranscript(REEL_TRANSCRIPT)];

    await sidebar.logic.initialize();

    expect(
      sidebar.pageInteractions.subscribeToContentProcessingRealtime,
    ).toHaveBeenCalledWith(
      { subscriptionId: sidebar.lastSubscriptionId(), jobId: "job-2" },
      { signal: expect.any(AbortSignal) },
    );
    expect(sidebar.pageInteractions.getContentEntities).toHaveBeenCalledWith({
      contentIds: [reel.id],
      includeTranscript: true,
    });
    expect(
      sidebar.logic.state.transcript?.map((segment) => segment.text),
    ).toEqual(REEL_TRANSCRIPT.map((segment) => segment.text));
  });

  it("stops following the job when the sidebar disconnects", async () => {
    const sidebar = createReaderSidebar({
      readerContent: { type: "twitter-video-transcript", sourceUrl: TWEET_URL },
    });
    sidebar.job.activeJobId = "job-1";
    sidebar.job.status = jobStatus("job-1");

    const initialized = sidebar.logic.initialize();
    await waitUntil(
      () =>
        sidebar.pageInteractions.getContentProcessingJobStatus.mock.calls
          .length === 1,
    );
    sidebar.logic.disconnect();
    await initialized;

    expect(
      sidebar.pageInteractions.unsubscribeFromContentProcessingRealtime,
    ).toHaveBeenCalledWith({ subscriptionId: sidebar.lastSubscriptionId() });
    expect(sidebar.logic.state.showTranscript).toBe("running");
    expect(sidebar.logic.state.error).toBeNull();
  });

  it("stops a subscription that still opens when the sidebar disconnects", async () => {
    const sidebar = createReaderSidebar({
      readerContent: { type: "twitter-video-transcript", sourceUrl: TWEET_URL },
    });
    sidebar.job.activeJobId = "job-1";
    const { pageInteractions } = sidebar;
    const subscribe = pageInteractions.subscribeToContentProcessingRealtime;
    subscribe.mockReturnValue(new Promise(() => {}));

    const initialized = sidebar.logic.initialize();
    await waitUntil(() => subscribe.mock.calls.length === 1);
    sidebar.logic.disconnect();
    await initialized;

    const options = subscribe.mock.lastCall?.[1];
    expect(options?.signal?.aborted).toBe(true);
    expect(
      pageInteractions.unsubscribeFromContentProcessingRealtime,
    ).toHaveBeenCalledOnce();
  });

  it("reports a failed job lookup, but not after the sidebar disconnects", async () => {
    const lookUpJob = async (options: { disconnect: boolean }) => {
      const sidebar = createReaderSidebar({
        readerContent: {
          type: "twitter-video-transcript",
          sourceUrl: TWEET_URL,
        },
      });
      const lookup = Promise.withResolvers<string | null>();
      sidebar.pageInteractions.getActiveContentProcessingJobIdForContentEntity.mockReturnValue(
        lookup.promise,
      );
      const initialized = sidebar.logic.initialize();
      await waitUntil(
        () =>
          sidebar.pageInteractions
            .getActiveContentProcessingJobIdForContentEntity.mock.calls
            .length === 1,
      );
      if (options.disconnect) sidebar.logic.disconnect();
      lookup.reject(new Error("Failed to fetch"));
      await initialized;
      return sidebar.capturedErrors;
    };

    expect(await lookUpJob({ disconnect: false })).toMatchObject([
      {
        type: "captureError",
        options: { context: "reader-sidebar:find-post-transcription-job" },
      },
    ]);
    expect(await lookUpJob({ disconnect: true })).toEqual([]);
  });
});
