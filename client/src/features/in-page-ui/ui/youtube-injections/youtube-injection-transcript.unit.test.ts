// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  addDesktopPlayer,
  clearDocument,
  createInjection,
  deferred,
  startWithPlayer,
  VIDEO_ID,
  WATCH_URL,
} from "./test-youtube-injection";

describe("YouTubeInjectionLogic transcript", () => {
  afterEach(() => {
    clearDocument();
    vi.restoreAllMocks();
  });

  it("loads the transcript on the first toggle and hides it on the next", async () => {
    addDesktopPlayer();
    const injection = createInjection();
    const { logic, youtubeTranscripts } = injection;
    await startWithPlayer(injection);

    await logic.toggleTranscript();

    expect(youtubeTranscripts.fetchTranscript).toHaveBeenCalledWith(
      VIDEO_ID,
      "en",
    );
    expect(logic.state.showTranscript).toBe("success");
    expect(logic.state.loadTranscriptState).toBe("success");
    expect(logic.state.transcript).toEqual([
      { offset: "00:00", duration: 40, text: "First words More words" },
      { offset: "00:40", duration: 20, text: "Last words" },
    ]);

    await logic.toggleTranscript();
    expect(logic.state.showTranscript).toBe("pristine");
    expect(youtubeTranscripts.fetchTranscript).toHaveBeenCalledTimes(1);
    await logic.cleanup();
  });

  it("shows the transcript error state when there is no transcript", async () => {
    addDesktopPlayer();
    const injection = createInjection();
    injection.youtubeTranscripts.fetchTranscript.mockResolvedValue(null);
    await startWithPlayer(injection);

    await injection.logic.toggleTranscript();

    expect(injection.logic.state.showTranscript).toBe("error");
    expect(injection.logic.state.transcript).toBeNull();
    await injection.logic.cleanup();
  });

  it("rejects and records a failed transcript load", async () => {
    addDesktopPlayer();
    const injection = createInjection();
    injection.youtubeTranscripts.fetchTranscript.mockRejectedValue(
      new Error("no captions"),
    );
    await startWithPlayer(injection);

    await expect(injection.logic.fetchTranscript()).rejects.toThrow(
      "no captions",
    );
    expect(injection.logic.state.loadTranscriptState).toBe("error");
    await injection.logic.cleanup();
  });

  it("does not load the transcript twice while one load runs", async () => {
    addDesktopPlayer();
    const injection = createInjection();
    const { logic, youtubeTranscripts } = injection;
    const pending = deferred<null>();
    youtubeTranscripts.fetchTranscript.mockReturnValueOnce(pending.promise);
    await startWithPlayer(injection);

    const first = logic.toggleTranscript();
    expect(logic.state.showTranscript).toBe("running");
    pending.resolve(null);
    await first;
    expect(youtubeTranscripts.fetchTranscript).toHaveBeenCalledTimes(1);
    await logic.cleanup();
  });

  it("opens the transcript in the sidebar", async () => {
    addDesktopPlayer();
    const injection = createInjection();
    await startWithPlayer(injection);

    injection.logic.openTranscriptInSidebar();

    expect(injection.emitted.at(-1)).toEqual({
      type: "sidebarOpen",
      route: "transcript",
      mode: "sidebar",
      forceOpen: true,
      readerContent: {
        type: "youtube-transcript",
        videoId: VIDEO_ID,
        sourceUrl: WATCH_URL,
        title: "Video title",
      },
    });
    await injection.logic.cleanup();
  });

  it("completes the onboarding step for the onboarding video transcript", async () => {
    addDesktopPlayer();
    const url = "https://www.youtube.com/watch?v=jM-b5-uD6jU";
    const injection = createInjection({ viewerSourceUrl: url });
    injection.player!.getVideoUrl.mockReturnValue(url);
    await startWithPlayer(injection);

    injection.logic.openTranscriptInSidebar();

    expect(injection.emitted.at(-1)).toEqual({
      type: "onboarding_completeSubsteps",
      substepIds: ["show-transcript-youtube"],
    });
    await injection.logic.cleanup();
  });

  it("reports a missing video for the transcript", async () => {
    const injection = createInjection({
      viewerSourceUrl: "https://example.com/article",
    });
    await injection.logic.initialize();

    injection.logic.openTranscriptInSidebar();
    await injection.logic.fetchTranscript();

    expect(injection.eventsOfType("showError")).toEqual([
      {
        type: "showError",
        errorCategory: "yellow",
        message: "No YouTube video found for transcript",
      },
    ]);
    expect(injection.youtubeTranscripts.fetchTranscript).not.toHaveBeenCalled();
    await injection.logic.cleanup();
  });

  it("reads the video from the cached entity without a player", async () => {
    const injection = createInjection({
      viewerSourceUrl: "https://example.com/article",
      player: null,
      currentContentEntity: {
        id: "video-1",
        type: "youtubeShorts",
        url: "https://www.youtube.com/shorts/abcdefghijk",
        title: "Short title",
        description: "Short channel",
      },
    });

    expect(injection.logic.getVideoMetadata()).toEqual({
      videoId: VIDEO_ID,
      videoUrl: WATCH_URL,
      videoTitle: "Short title",
      videoChannel: "Short channel",
    });
  });
});

describe("YouTubeInjectionLogic save", () => {
  afterEach(() => {
    clearDocument();
    vi.restoreAllMocks();
  });

  it("saves an unsaved video and opens the notes", async () => {
    addDesktopPlayer();
    const injection = createInjection({
      currentContentEntity: {
        id: "video-1",
        type: "youtube",
        external_id: VIDEO_ID,
        unsaved: true,
      },
    });
    await startWithPlayer(injection);

    await injection.logic.saveVideo();

    expect(injection.globalLogic.activateViewerContent).toHaveBeenCalledWith(
      "video-1",
      { readyForStorageOps: true },
    );
    expect(injection.globalLogic.saveCurrentPage).toHaveBeenCalledTimes(1);
    expect(injection.eventsOfType("sidebarOpen")).toEqual([
      { type: "sidebarOpen", tab: "notes" },
    ]);
    await injection.logic.cleanup();
  });

  it("saves a saved video again without the sidebar", async () => {
    addDesktopPlayer();
    const injection = createInjection({
      currentContentEntity: {
        id: "video-1",
        type: "youtube",
        external_id: VIDEO_ID,
      },
    });
    await startWithPlayer(injection);

    await injection.logic.saveVideo();

    expect(injection.globalLogic.saveCurrentPage).toHaveBeenCalledTimes(1);
    expect(injection.globalLogic.activateViewerContent).not.toHaveBeenCalled();
    expect(injection.eventsOfType("sidebarOpen")).toEqual([]);
    await injection.logic.cleanup();
  });

  it("does not save on a YouTube page before the content script loads", async () => {
    addDesktopPlayer();
    const injection = createInjection({
      currentContentEntity: { id: "video-1", type: "youtube" },
    });
    injection.globalState.csLoadState = "running";
    await startWithPlayer(injection);

    await injection.logic.saveVideo();

    expect(injection.globalLogic.saveCurrentPage).not.toHaveBeenCalled();
    await injection.logic.cleanup();
  });

  it("activates the cached video and saves it outside a YouTube page", async () => {
    const injection = createInjection({
      viewerSourceUrl: "https://example.com/article",
      player: null,
      currentContentEntity: {
        id: "video-1",
        type: "youtube",
        external_id: VIDEO_ID,
      },
    });

    await injection.logic.saveVideo();

    expect(injection.globalLogic.activateViewerContent).toHaveBeenCalledWith(
      "video-1",
      { readyForStorageOps: true },
    );
    expect(
      injection.globalLogic.addContentEntitiesToCache,
    ).not.toHaveBeenCalled();
    expect(injection.globalLogic.saveCurrentPage).toHaveBeenCalledTimes(1);
    expect(injection.eventsOfType("sidebarOpen")).toEqual([
      { type: "sidebarOpen", tab: "notes" },
    ]);
  });

  it("saves the current video before another cached entity of it", async () => {
    const injection = createInjection({
      viewerSourceUrl: "https://example.com/article",
      player: null,
      currentContentEntity: { id: "video-1", type: "youtube", url: WATCH_URL },
    });
    const entities = injection.globalState.contentEntities;
    const current = entities["video-1"];
    delete entities["video-1"];
    entities.older = { id: "older", type: "youtube", external_id: VIDEO_ID };
    entities["video-1"] = current;

    await injection.logic.saveVideo();

    expect(injection.globalLogic.activateViewerContent).toHaveBeenCalledWith(
      "video-1",
      { readyForStorageOps: true },
    );
  });

  it("shows the save feedback for an update of the current video only", async () => {
    addDesktopPlayer();
    const injection = createInjection({
      currentContentEntity: {
        id: "video-1",
        type: "youtube",
        external_id: VIDEO_ID,
      },
    });
    const { logic, events } = injection;
    await startWithPlayer(injection);

    events.emit({
      type: "entityUpdated",
      entity: { id: "other", type: "youtube", external_id: "zzzzzzzzzzz" },
    } as never);
    expect(logic.state.hasLocalSaveFeedback).toBe(false);

    events.emit({
      type: "entityCreated",
      entity: { id: "video-1", type: "youtube", external_id: VIDEO_ID },
    } as never);
    expect(logic.state.hasLocalSaveFeedback).toBe(true);

    events.emit({
      type: "entityUpdated",
      entity: {
        id: "video-1",
        type: "youtube",
        external_id: VIDEO_ID,
        unsaved: true,
      },
    } as never);
    expect(logic.state.hasLocalSaveFeedback).toBe(false);
    await logic.cleanup();
  });

  it("removes the UI when the current entity stops being a YouTube video", async () => {
    const injection = createInjection({
      viewerSourceUrl: "https://example.com/article",
      currentContentEntity: { id: "video-1", type: "youtube" },
    });
    await startWithPlayer(injection);
    injection.globalState.contentEntities["video-1"] = {
      id: "video-1",
      type: "page",
    };
    injection.player!.isConnected.mockReturnValue(false);

    injection.events.emit({
      type: "__deprecated_currentContentEntityUpdated",
    } as never);

    expect(injection.player!.removeListeners).toHaveBeenCalled();
    expect(injection.logic.state.mountPoint).toBeNull();
    await injection.logic.cleanup();
  });
});
