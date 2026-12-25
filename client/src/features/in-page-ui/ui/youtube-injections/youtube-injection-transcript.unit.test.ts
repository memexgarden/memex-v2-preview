// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { openErrorBox } from "@/features/in-page-ui/ui/error-box/test-error-box";
import {
  addDesktopPlayer,
  clearDocument,
  createInjection,
  startWithPlayer,
  VIDEO_ID,
  WATCH_URL,
} from "./test-youtube-injection";

type Logic = ReturnType<typeof createInjection>["logic"];

describe("YouTubeInjectionLogic transcript", () => {
  afterEach(() => {
    clearDocument();
    vi.restoreAllMocks();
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

  it.each([
    ["Transcript", (logic: Logic) => logic.openTranscriptInSidebar()],
    ["Summarize", (logic: Logic) => logic.summarizeVideo()],
    ["Add Note", (logic: Logic) => logic.addNoteFromRange()],
  ])("asks for a video when %s finds none on the page", async (_name, run) => {
    const injection = createInjection({
      viewerSourceUrl: "https://example.com/article",
    });
    await injection.logic.initialize();
    const shown = await openErrorBox(injection.events);

    await run(injection.logic);

    expect(shown()).toEqual([
      "Could not find a YouTube video on this page. Open a video and try again.",
    ]);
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
