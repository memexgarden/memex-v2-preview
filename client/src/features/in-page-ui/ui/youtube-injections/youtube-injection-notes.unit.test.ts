// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { openErrorBox } from "@/features/in-page-ui/ui/error-box/test-error-box";
import {
  mapSharedContentIdDeterministicSync,
  mapUserTimedSelectorContentIdDeterministic,
} from "@app/common/features/core/utils/content/content-id-policy";
import {
  addDesktopPlayer,
  clearDocument,
  createInjection,
  deferred,
  startWithPlayer,
  USER_ID,
  VIDEO_ID,
  WATCH_URL,
} from "./test-youtube-injection";

const VIDEO_ENTITY_ID = mapSharedContentIdDeterministicSync({
  type: "youtube",
  externalId: VIDEO_ID,
});

function rangeSelectorId(startTime: number, endTime?: number) {
  return mapUserTimedSelectorContentIdDeterministic({
    externalId: VIDEO_ID,
    selectorType: "media_range",
    startTime,
    ...(endTime != null ? { endTime } : {}),
  });
}

describe("YouTubeInjectionLogic notes", () => {
  afterEach(() => {
    clearDocument();
    vi.restoreAllMocks();
  });

  it("adds a note at the current time and caches the video", async () => {
    addDesktopPlayer();
    const injection = createInjection();
    const { logic, globalLogic, player } = injection;
    await startWithPlayer(injection);
    player!.media.currentTime = 42;

    await logic.addNoteFromRange();

    const selectorId = await rangeSelectorId(42);
    const cached = globalLogic.addContentEntitiesToCache.mock.calls.map(
      ([entities]) => entities[0],
    );
    expect(cached[0]).toMatchObject({
      id: VIDEO_ENTITY_ID,
      type: "youtube",
      external_id: VIDEO_ID,
      url: WATCH_URL,
      title: "Video title",
      description: "Channel",
      unsaved: true,
    });
    expect(cached[1]).toMatchObject({
      id: selectorId,
      selector_type: "media_range",
      target_id: VIDEO_ENTITY_ID,
      external_id: VIDEO_ID,
      start_time: 42,
      end_time: undefined,
      color: 1,
      unsaved: true,
    });
    expect(injection.emitted.slice(-2)).toEqual([
      { type: "onboarding_completeSubsteps", substepIds: ["timestamp-note"] },
      {
        type: "sidebarOpen",
        tab: "notes",
        selectorReferenceRouting: "new-note",
        initEditor: { "memex-reference": { contentId: selectorId } },
      },
    ]);
    await logic.cleanup();
  });

  it("adds a range note into the last notes editor on shift", async () => {
    addDesktopPlayer();
    const injection = createInjection();
    const { logic, globalState } = injection;
    globalState.lastActiveEditorId = "notes-list-7";
    await startWithPlayer(injection);
    logic.updateRange([10, 20]);

    await logic.createAnnotation({ shiftKey: true });

    const selectorId = await rangeSelectorId(20, 40);
    expect(injection.emitted.slice(-2)).toEqual([
      { type: "onboarding_completeSubsteps", substepIds: ["range-note"] },
      {
        type: "sidebarOpen",
        tab: "notes",
        selectorReferenceRouting: "last-active-editor",
        initEditor: {
          editorId: "notes-list-7",
          "memex-reference": { contentId: selectorId },
        },
      },
    ]);
    await logic.cleanup();
  });

  it("asks to wait while the duration loads for a note or a summary of a range", async () => {
    addDesktopPlayer();
    const injection = createInjection();
    injection.player!.media.duration = 0;
    const { logic } = injection;
    await startWithPlayer(injection);
    logic.updateRange([10, 20]);

    for (const action of [logic.addNoteFromRange, logic.summarizeVideo]) {
      const shown = await openErrorBox(injection.events);
      await action();
      expect(shown()).toEqual([
        "Video duration is still loading. Please try again.",
      ]);
    }
    expect(
      injection.globalLogic.addContentEntitiesToCache,
    ).not.toHaveBeenCalled();
    await logic.cleanup();
  });

  it("reports a note or a requested timestamp without a user", async () => {
    addDesktopPlayer();
    const injection = createInjection();
    const { logic, globalState, events } = injection;
    globalState.user = null;
    await startWithPlayer(injection);

    const report = {
      type: "showError",
      errorCategory: "red",
      message:
        "Failed to add video timestamp: User must be authenticated to create video range selectors",
    };
    await logic.addNoteFromRange();
    expect(injection.eventsOfType("showError")).toEqual([report]);

    events.emit({
      type: "youtubeTimestampReferenceRequested",
      routing: "new-note",
    } as never);
    await vi.waitFor(() =>
      expect(injection.eventsOfType("showError")).toEqual([report, report]),
    );
    await logic.cleanup();
  });

  it("adds a requested timestamp at the current time with the given routing", async () => {
    addDesktopPlayer();
    const injection = createInjection();
    const { logic, events, player } = injection;
    await startWithPlayer(injection);
    logic.updateRange([10, 20]);
    player!.media.currentTime = 12;

    events.emit({
      type: "youtubeTimestampReferenceRequested",
      routing: "last-active-editor",
    } as never);

    const selectorId = await rangeSelectorId(12);
    await vi.waitFor(() =>
      expect(injection.eventsOfType("sidebarOpen")).toEqual([
        {
          type: "sidebarOpen",
          tab: "notes",
          selectorReferenceRouting: "last-active-editor",
          initEditor: { "memex-reference": { contentId: selectorId } },
        },
      ]),
    );
    await logic.cleanup();
  });

  it("blocks a note on an embed until the video plays", async () => {
    const actionBar = document.createElement("div");
    document.body.append(actionBar);
    const injection = createInjection({ viewerActionBarMountPoint: actionBar });
    const { logic, events, player } = injection;
    await startWithPlayer(injection);
    const shown = await openErrorBox(events);

    await logic.addNoteFromRange();
    events.emit({
      type: "youtubeTimestampReferenceRequested",
      routing: "new-note",
    } as never);

    expect(injection.eventsOfType("sidebarOpen")).toEqual([]);
    expect(shown()).toEqual(["Play the video to add your first note"]);

    player!.media.currentTime = 3;
    await logic.addNoteFromRange();
    expect(injection.eventsOfType("sidebarOpen")).toHaveLength(1);
    await logic.cleanup();
  });

  it("summarizes the whole video and runs it at once without an AI chat", async () => {
    addDesktopPlayer();
    const injection = createInjection();
    const { logic, globalState } = injection;
    await startWithPlayer(injection);

    await logic.summarizeVideo();
    await logic.summarizeVideo({ adjustPrompt: true });
    globalState.activeEditorId = "agent-chat-1";
    await logic.summarizeVideo();

    const summarize = {
      type: "sidebarOpen",
      tab: "summarize",
      selectorReferenceRouting: "last-active-editor",
      initEditor: { "memex-reference": { contentId: VIDEO_ENTITY_ID } },
    };
    expect(injection.eventsOfType("sidebarOpen")).toEqual([
      { ...summarize, instantExecute: true },
      { ...summarize, instantExecute: false },
      { ...summarize, instantExecute: false },
    ]);
    await logic.cleanup();
  });

  it("summarizes a selected range through a range selector", async () => {
    addDesktopPlayer();
    const injection = createInjection();
    const { logic } = injection;
    await startWithPlayer(injection);
    logic.updateRange([50, 100]);

    await logic.summarizeVideo();

    const selectorId = await rangeSelectorId(100, 200);
    expect(
      injection.globalLogic.addContentEntitiesToCache.mock.calls.at(-1)?.[0][0],
    ).toMatchObject({ id: selectorId, start_time: 100, end_time: 200 });
    expect(injection.eventsOfType("sidebarOpen")).toEqual([
      {
        type: "sidebarOpen",
        tab: "summarize",
        selectorReferenceRouting: "last-active-editor",
        initEditor: { "memex-reference": { contentId: selectorId } },
        instantExecute: true,
      },
    ]);
    await logic.cleanup();
  });

  it("opens the demo summary for the onboarding video without an AI provider", async () => {
    addDesktopPlayer();
    const injection = createInjection({
      viewerSourceUrl: "https://www.youtube.com/watch?v=jM-b5-uD6jU",
    });
    injection.player!.getVideoUrl.mockReturnValue(
      "https://www.youtube.com/watch?v=jM-b5-uD6jU",
    );
    await startWithPlayer(injection);

    await injection.logic.summarizeVideo();

    const [open, onboarding] = injection.emitted.slice(-2);
    expect(open).toMatchObject({
      type: "sidebarOpen",
      route: "agent-chat",
      mode: "sidebar",
      forceOpen: true,
      skipProviderGate: true,
    });
    expect(onboarding).toEqual({
      type: "onboarding_completeSubsteps",
      substepIds: ["summarize-youtube"],
    });
    expect(
      injection.globalLogic.addContentEntitiesToCache,
    ).not.toHaveBeenCalled();
    await injection.logic.cleanup();
  });
});

describe("YouTubeInjectionLogic notes after cleanup", () => {
  afterEach(() => {
    clearDocument();
    vi.restoreAllMocks();
  });

  it("does not add a note when cleanup comes during the note id", async () => {
    addDesktopPlayer();
    const injection = createInjection();
    const { logic, globalLogic } = injection;
    await startWithPlayer(injection);
    logic.updateRange([10, 20]);

    const note = logic.addNoteFromRange();
    const closing = logic.cleanup();
    await note;
    await closing;

    expect(injection.eventsOfType("sidebarOpen")).toEqual([]);
    expect(injection.eventsOfType("onboarding_completeSubsteps")).toEqual([]);
    const cachedTypes = globalLogic.addContentEntitiesToCache.mock.calls.map(
      ([entities]) => entities[0]?.type,
    );
    expect(cachedTypes).not.toContain("selector");
  });

  it("does not open a range summary when cleanup comes during the selector id", async () => {
    addDesktopPlayer();
    const injection = createInjection();
    const { logic } = injection;
    await startWithPlayer(injection);
    logic.updateRange([10, 20]);

    const summary = logic.summarizeVideo();
    const closing = logic.cleanup();
    await summary;
    await closing;

    expect(injection.eventsOfType("sidebarOpen")).toEqual([]);
  });
});

describe("YouTubeInjectionLogic snapshot", () => {
  afterEach(() => {
    clearDocument();
    vi.restoreAllMocks();
  });

  const VIDEO_ENTITY = {
    id: "video-1",
    type: "youtube",
    external_id: VIDEO_ID,
    url: WATCH_URL,
  };

  it("caches the screenshot, opens a note and uploads the image", async () => {
    addDesktopPlayer();
    document.title = "Video page";
    const injection = createInjection({ currentContentEntity: VIDEO_ENTITY });
    const { logic, globalLogic, imageSupport, player } = injection;
    await startWithPlayer(injection);
    player!.media.currentTime = 15;

    await logic.takeSnapshot();

    const selectorId = await mapUserTimedSelectorContentIdDeterministic({
      externalId: VIDEO_ID,
      selectorType: "video_screenshot",
      startTime: 15,
    });
    expect(globalLogic.generateImageContentId).toHaveBeenCalledWith("c2hvdA==");
    const cached = globalLogic.addContentEntitiesToCache.mock.calls.map(
      ([entities]) => entities[0],
    );
    expect(cached).toEqual([
      expect.objectContaining({
        id: selectorId,
        selector_type: "video_screenshot",
        target_id: "video-1",
        image_id: "image-1",
        start_time: 15,
      }),
      expect.objectContaining({
        id: "image-1",
        type: "image",
        source_url: "data:image/png;base64,c2hvdA==",
      }),
    ]);
    expect(injection.eventsOfType("sidebarOpen")).toEqual([
      {
        type: "sidebarOpen",
        tab: "notes",
        selectorReferenceRouting: "new-note",
        initEditor: { "memex-reference": { contentId: selectorId } },
      },
    ]);
    expect(logic.state.takeSnapshotLoadState).toBe("success");
    expect(imageSupport.uploadImage).toHaveBeenCalledWith({
      id: "image-1",
      bytes: "c2hvdA==",
      mimeType: "image/png",
      expectedUserId: USER_ID,
      skipContentEntitySave: true,
      description: "",
      fileName: "image-1",
      isReference: true,
      sourceUrl: WATCH_URL,
      sourceTitle: "Video page",
    });
    await logic.cleanup();
  });

  it("reports a failed screenshot upload", async () => {
    addDesktopPlayer();
    const injection = createInjection({ currentContentEntity: VIDEO_ENTITY });
    injection.imageSupport.uploadImage.mockRejectedValue(new Error("offline"));
    await startWithPlayer(injection);

    await injection.logic.takeSnapshot();

    await vi.waitFor(() =>
      expect(injection.eventsOfType("showError")).toEqual([
        {
          type: "showError",
          errorCategory: "red",
          message: "Error uploading screenshot: offline",
        },
      ]),
    );
    await injection.logic.cleanup();
  });

  it("does nothing without a screenshot and fails without a user", async () => {
    addDesktopPlayer();
    const injection = createInjection({ currentContentEntity: VIDEO_ENTITY });
    const { logic, player, globalState } = injection;
    await startWithPlayer(injection);

    player!.getScreenshot.mockResolvedValueOnce(null);
    await logic.takeSnapshot();
    expect(injection.globalLogic.generateImageContentId).not.toHaveBeenCalled();

    globalState.user = null;
    await logic.takeSnapshot();
    expect(logic.state.takeSnapshotLoadState).toBe("error");
    expect(logic.state.takeSnapshotLoadError).toBe(
      "User must be authenticated to save screenshots",
    );
    await logic.cleanup();
  });

  it("stops a snapshot when cleanup comes during the screenshot", async () => {
    addDesktopPlayer();
    const injection = createInjection({ currentContentEntity: VIDEO_ENTITY });
    const { logic, player, globalLogic } = injection;
    const screenshot = deferred<{ base64: string; mimeType: string } | null>();
    player!.getScreenshot.mockReturnValueOnce(screenshot.promise);
    await startWithPlayer(injection);

    const snapshot = logic.takeSnapshot();
    await vi.waitFor(() => expect(player!.getScreenshot).toHaveBeenCalled());
    const closing = logic.cleanup();
    screenshot.resolve({ base64: "c2hvdA==", mimeType: "image/png" });
    await snapshot;
    await closing;

    expect(globalLogic.generateImageContentId).not.toHaveBeenCalled();
    expect(globalLogic.addContentEntitiesToCache).not.toHaveBeenCalled();
  });

  it("stops a snapshot when cleanup comes during the image id", async () => {
    addDesktopPlayer();
    const injection = createInjection({ currentContentEntity: VIDEO_ENTITY });
    const { logic, globalLogic, imageSupport } = injection;
    const imageId = deferred<string>();
    globalLogic.generateImageContentId.mockReturnValueOnce(imageId.promise);
    await startWithPlayer(injection);

    const snapshot = logic.takeSnapshot();
    await vi.waitFor(() =>
      expect(globalLogic.generateImageContentId).toHaveBeenCalled(),
    );
    const closing = logic.cleanup();
    imageId.resolve("image-1");
    await snapshot;
    await closing;

    expect(globalLogic.addContentEntitiesToCache).not.toHaveBeenCalled();
    expect(injection.eventsOfType("sidebarOpen")).toEqual([]);
    expect(imageSupport.uploadImage).not.toHaveBeenCalled();
  });

  it("shows the extension-only overlay outside a YouTube page", async () => {
    const injection = createInjection({
      viewerSourceUrl: "https://example.com/article",
      currentContentEntity: VIDEO_ENTITY,
    });
    await startWithPlayer(injection);

    await injection.logic.takeSnapshot();

    expect(injection.globalLogic.showFullScreenOverlay).toHaveBeenCalledWith(
      "extension-only-feature",
      undefined,
      "shadow-root",
    );
    expect(injection.player!.getScreenshot).not.toHaveBeenCalled();
    await injection.logic.cleanup();
  });
});
