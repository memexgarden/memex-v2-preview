// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  addDesktopPlayer,
  clearDocument,
  createInjection,
  deferred,
  INTERFACE_VISIBLE_KEY,
  PLAYBACK_SPEED_KEY,
  startWithPlayer,
  waitUntil,
} from "./test-youtube-injection";

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("YouTubeInjectionLogic playback", () => {
  afterEach(() => {
    clearDocument();
    vi.restoreAllMocks();
  });

  it("sets a stepped and clamped playback speed on the player, page and storage", async () => {
    addDesktopPlayer();
    const injection = createInjection();
    const { logic, player, youtubeTranscripts, settingsModule } = injection;
    await startWithPlayer(injection);

    logic.setPlaybackSpeed(1.3);
    expect(logic.state.playbackSpeed).toBe(1.25);
    expect(player!.setPlaybackRate).toHaveBeenLastCalledWith(1.25);
    expect(youtubeTranscripts.setPagePlaybackRate).toHaveBeenLastCalledWith(
      1.25,
    );
    expect(settingsModule.setLocalSetting).toHaveBeenLastCalledWith(
      PLAYBACK_SPEED_KEY,
      1.25,
    );
    await sleep(0);

    logic.setPlaybackSpeed(1.4);
    expect(logic.state.playbackSpeed).toBe(1.5);
    await sleep(0);

    logic.setPlaybackSpeed(9);
    expect(logic.state.playbackSpeed).toBe(5);
    await sleep(0);
    logic.setPlaybackSpeed(0.1);
    expect(logic.state.playbackSpeed).toBe(0.5);

    const calls = settingsModule.setLocalSetting.mock.calls.length;
    logic.setPlaybackSpeed(Number.NaN);
    expect(logic.state.playbackSpeed).toBe(0.5);
    expect(settingsModule.setLocalSetting).toHaveBeenCalledTimes(calls);
    await logic.cleanup();
  });

  it("syncs the page again when the same speed is set again", async () => {
    addDesktopPlayer();
    const injection = createInjection();
    const { logic, youtubeTranscripts } = injection;
    await startWithPlayer(injection);

    logic.setPlaybackSpeed(1.5);
    await waitUntil(
      () => youtubeTranscripts.setPagePlaybackRate.mock.calls.length === 1,
    );
    await sleep(0);
    logic.setPlaybackSpeed(1.5);

    expect(youtubeTranscripts.setPagePlaybackRate.mock.calls).toEqual([
      [1.5],
      [1.5],
    ]);
    await logic.cleanup();
  });

  it("applies a stored speed to the player and the page when the player loads", async () => {
    addDesktopPlayer();
    const injection = createInjection({
      localSettings: { [PLAYBACK_SPEED_KEY]: 2 },
    });

    await startWithPlayer(injection);

    expect(injection.player!.setPlaybackRate).toHaveBeenCalledWith(2);
    await waitUntil(
      () =>
        injection.youtubeTranscripts.setPagePlaybackRate.mock.calls.length > 0,
    );
    expect(
      injection.youtubeTranscripts.setPagePlaybackRate,
    ).toHaveBeenCalledWith(2);
    await injection.logic.cleanup();
  });

  it("does not sync the page speed when the source is not a YouTube page", async () => {
    const injection = createInjection({
      viewerSourceUrl: "https://example.com/article",
      currentContentEntity: {
        id: "video-1",
        type: "youtube",
        external_id: "abcdefghijk",
      },
    });
    await startWithPlayer(injection);

    injection.logic.setPlaybackSpeed(2);

    expect(injection.player!.setPlaybackRate).toHaveBeenLastCalledWith(2);
    expect(
      injection.youtubeTranscripts.setPagePlaybackRate,
    ).not.toHaveBeenCalled();
    await injection.logic.cleanup();
  });

  it("sends only the latest speed after a page sync in flight", async () => {
    addDesktopPlayer();
    const injection = createInjection();
    const { logic, youtubeTranscripts } = injection;
    const first = deferred<undefined>();
    youtubeTranscripts.setPagePlaybackRate.mockReturnValueOnce(first.promise);
    await startWithPlayer(injection);

    logic.setPlaybackSpeed(1.5);
    logic.setPlaybackSpeed(2);
    logic.setPlaybackSpeed(2.5);
    expect(youtubeTranscripts.setPagePlaybackRate.mock.calls).toEqual([[1.5]]);

    first.resolve(undefined);
    await waitUntil(
      () => youtubeTranscripts.setPagePlaybackRate.mock.calls.length === 2,
    );
    expect(youtubeTranscripts.setPagePlaybackRate.mock.calls).toEqual([
      [1.5],
      [2.5],
    ]);
    await logic.cleanup();
  });

  it("reports a failed page speed sync and tries again on the next speed", async () => {
    addDesktopPlayer();
    const injection = createInjection();
    const { logic, youtubeTranscripts } = injection;
    youtubeTranscripts.setPagePlaybackRate.mockRejectedValueOnce(
      new Error("no tab"),
    );
    await startWithPlayer(injection);

    logic.setPlaybackSpeed(1.5);
    await waitUntil(() => injection.eventsOfType("showError").length > 0);

    expect(injection.eventsOfType("showError")).toEqual([
      {
        type: "showError",
        errorCategory: "yellow",
        message: "Could not sync the playback speed with YouTube.",
      },
    ]);
    logic.setPlaybackSpeed(2);
    expect(youtubeTranscripts.setPagePlaybackRate).toHaveBeenLastCalledWith(2);
    await logic.cleanup();
  });

  it("does not report a failed page speed sync after cleanup", async () => {
    addDesktopPlayer();
    const injection = createInjection();
    const pending = deferred<undefined>();
    injection.youtubeTranscripts.setPagePlaybackRate.mockReturnValueOnce(
      pending.promise,
    );
    await startWithPlayer(injection);

    injection.logic.setPlaybackSpeed(1.5);
    await injection.logic.cleanup();
    pending.reject(new Error("no tab"));
    await sleep(0);

    expect(injection.eventsOfType("showError")).toEqual([]);
  });

  it("follows a speed change on the page and stores it", async () => {
    addDesktopPlayer();
    const injection = createInjection();
    const { logic, player, settingsModule } = injection;
    await startWithPlayer(injection);

    player!.media.rate = 2.1;
    for (const listener of player!.listeners.rateChange) listener();

    expect(player!.setDefaultPlaybackRate).toHaveBeenCalledWith(2.1);
    expect(logic.state.playbackSpeed).toBe(2);
    expect(settingsModule.setLocalSetting).toHaveBeenCalledWith(
      PLAYBACK_SPEED_KEY,
      2,
    );
    await logic.cleanup();
  });

  it("ignores a page speed change during an advert or a page sync", async () => {
    const { player: playerElement } = addDesktopPlayer();
    const moviePlayer = document.createElement("div");
    moviePlayer.id = "movie_player";
    moviePlayer.className = "ad-showing";
    playerElement.append(moviePlayer);
    const injection = createInjection();
    const { logic, player, youtubeTranscripts } = injection;
    await startWithPlayer(injection);

    player!.media.rate = 2;
    for (const listener of player!.listeners.rateChange) listener();
    expect(logic.state.playbackSpeed).toBe(1);

    moviePlayer.className = "";
    youtubeTranscripts.setPagePlaybackRate.mockReturnValueOnce(
      new Promise(() => undefined),
    );
    logic.setPlaybackSpeed(1.5);
    player!.media.rate = 3;
    for (const listener of player!.listeners.rateChange) listener();
    expect(logic.state.playbackSpeed).toBe(1.5);
    await logic.cleanup();
  });

  it("updates the video time and the started flag from time updates", async () => {
    addDesktopPlayer();
    const injection = createInjection();
    const { logic, player } = injection;
    await startWithPlayer(injection);
    expect(logic.state.hasVideoStarted).toBe(false);

    player!.media.currentTime = 10;
    for (const listener of player!.listeners.timeUpdate) listener();
    expect(logic.state.videoTime).toBe(10);
    expect(logic.state.hasVideoStarted).toBe(true);

    player!.media.currentTime = 10.3;
    for (const listener of player!.listeners.timeUpdate) listener();
    expect(logic.state.videoTime).toBe(10);
    await logic.cleanup();
  });

  it("seeks the player and ignores stale time updates after a jump", async () => {
    addDesktopPlayer();
    const injection = createInjection();
    const { logic, player } = injection;
    await startWithPlayer(injection);

    logic.jumpToTime(50);
    expect(player!.setCurrentTime).toHaveBeenCalledWith(50, {
      preservePlayback: true,
    });
    expect(logic.state.videoTime).toBe(50);
    expect(logic.state.hasVideoStarted).toBe(true);

    player!.media.currentTime = 10;
    for (const listener of player!.listeners.timeUpdate) listener();
    expect(logic.state.videoTime).toBe(50);

    player!.media.currentTime = 51;
    for (const listener of player!.listeners.timeUpdate) listener();
    expect(logic.state.videoTime).toBe(51);
    await logic.cleanup();
  });

  it("seeks after the player is found when a jump comes first", async () => {
    addDesktopPlayer();
    const injection = createInjection();
    const { logic, player, video } = injection;
    const search = deferred<typeof player>();
    video.findFirstVideoPlayer.mockReturnValueOnce(search.promise);
    await logic.initialize();
    await waitUntil(() => video.findFirstVideoPlayer.mock.calls.length === 1);

    logic.jumpToTime(30);
    expect(logic.state.videoTime).toBe(30);
    expect(player!.setCurrentTime).not.toHaveBeenCalled();

    await waitUntil(() => player!.setCurrentTime.mock.calls.length > 0);
    expect(player!.setCurrentTime).toHaveBeenCalledWith(30, {
      preservePlayback: true,
    });
    search.resolve(player);
    await logic.cleanup();
  });

  it("updates the duration when the player reports a change", async () => {
    addDesktopPlayer();
    const injection = createInjection();
    const { logic, player } = injection;
    await startWithPlayer(injection);

    player!.media.duration = 320;
    for (const listener of player!.listeners.durationChange) listener();
    expect(logic.state.videoDuration).toBe(320);

    player!.media.duration = Number.NaN;
    for (const listener of player!.listeners.durationChange) listener();
    expect(logic.state.videoDuration).toBe(320);
    await logic.cleanup();
  });

  it("toggles the interface and stores the choice", async () => {
    addDesktopPlayer();
    const injection = createInjection();
    await startWithPlayer(injection);

    injection.logic.toggleInterface();
    expect(injection.logic.state.isInterfaceVisible).toBe(false);
    expect(injection.settingsModule.setLocalSetting).toHaveBeenLastCalledWith(
      INTERFACE_VISIBLE_KEY,
      false,
    );

    injection.logic.toggleInterface();
    expect(injection.logic.state.isInterfaceVisible).toBe(true);
    await injection.logic.cleanup();
  });

  it("keeps the settings of the newest session when an older load ends last", async () => {
    addDesktopPlayer();
    const injection = createInjection();
    const { logic, settingsModule, events } = injection;
    const oldSpeed = deferred<unknown>();
    let speedReads = 0;
    settingsModule.getLocalSetting.mockImplementation(async (key: string) => {
      if (key !== PLAYBACK_SPEED_KEY) return undefined;
      speedReads += 1;
      return speedReads === 1 ? oldSpeed.promise : 1.25;
    });

    await logic.initialize();
    await waitUntil(() => speedReads === 1);
    events.emit({ type: "page_urlChanged" } as never);
    await waitUntil(
      () => logic.state.hasVideoPlayer && logic.state.playbackSpeed === 1.25,
    );
    oldSpeed.resolve(2);
    await sleep(20);

    expect(logic.state.playbackSpeed).toBe(1.25);
    await logic.cleanup();
  });

  it("drops a pending jump when a new video session starts", async () => {
    addDesktopPlayer();
    const injection = createInjection();
    const { logic, player, video, events } = injection;
    let hasPlayer = false;
    video.findFirstVideoPlayer.mockImplementation(async () =>
      hasPlayer ? player : null,
    );
    await logic.initialize();
    await waitUntil(() => video.findFirstVideoPlayer.mock.calls.length > 0);

    logic.jumpToTime(30);
    events.emit({ type: "page_urlChanged" } as never);
    hasPlayer = true;
    await waitUntil(() => logic.state.hasVideoPlayer);
    await sleep(20);

    expect(player!.setCurrentTime).not.toHaveBeenCalled();
    await logic.cleanup();
  });

  it("syncs the stored speed with the page again in a new video session", async () => {
    addDesktopPlayer();
    const injection = createInjection({
      localSettings: { [PLAYBACK_SPEED_KEY]: 2 },
    });
    const { logic, events, youtubeTranscripts } = injection;
    const pageSyncs = () => youtubeTranscripts.setPagePlaybackRate.mock.calls;
    await startWithPlayer(injection);
    await waitUntil(() => pageSyncs().length === 1);

    events.emit({ type: "page_urlChanged" } as never);
    await waitUntil(() => pageSyncs().length === 2);

    expect(pageSyncs()).toEqual([[2], [2]]);
    await logic.cleanup();
  });

  it("stops the search for a player when the injection stops", async () => {
    vi.useFakeTimers();
    try {
      const { logic, video } = createInjection({ player: null });
      await logic.initialize();
      await vi.advanceTimersByTimeAsync(400);
      expect(video.findFirstVideoPlayer).toHaveBeenCalledTimes(2);

      await logic.cleanup();

      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps one search for a player when the user jumps again", async () => {
    vi.useFakeTimers();
    try {
      const { logic, video } = createInjection({ player: null });
      await logic.initialize();
      await vi.advanceTimersByTimeAsync(0);
      logic.jumpToTime(30);
      logic.jumpToTime(50);
      await vi.advanceTimersByTimeAsync(0);
      video.findFirstVideoPlayer.mockClear();

      await vi.advanceTimersByTimeAsync(400);

      expect(video.findFirstVideoPlayer).toHaveBeenCalledOnce();
      await logic.cleanup();
    } finally {
      vi.useRealTimers();
    }
  });
});
