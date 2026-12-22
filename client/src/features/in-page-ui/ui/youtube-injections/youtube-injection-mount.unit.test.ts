// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CHAPTER_SUMMARIZE_CONTAINER_ID,
  MOBILE_SPEED_CONTROL_CONTAINER_ID,
  PLAYER_BUTTON_CONTAINER_ID,
  PLAYER_BUTTON_WRAPPER_ID,
  REACT_ROOTS,
} from "./constants";
import {
  addDesktopPlayer,
  clearDocument,
  createInjection,
  deferred,
  installMutationObserverFake,
  INTERFACE_VISIBLE_KEY,
  PLAYBACK_SPEED_KEY,
  startWithPlayer,
  waitUntil,
} from "./test-youtube-injection";

const MAIN_ROOT_SELECTOR = `#${REACT_ROOTS.youtubeInterface}`;

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("YouTubeInjectionLogic mount points", () => {
  afterEach(() => {
    clearDocument();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("loads the stored settings and mounts after the desktop player", async () => {
    const { player, leftControls } = addDesktopPlayer();
    const injection = createInjection({
      viewerSourceUrl: "https://www.youtube.com/watch?v=abcdefghijk",
      localSettings: {
        [INTERFACE_VISIBLE_KEY]: false,
        [PLAYBACK_SPEED_KEY]: 1.6,
      },
    });
    const { logic } = injection;

    expect(logic.state.isYoutubePage).toBe(true);
    await startWithPlayer(injection);

    expect(logic.state.isInterfaceVisible).toBe(false);
    expect(logic.state.playbackSpeed).toBe(1.5);
    expect(logic.state.videoDuration).toBe(200);
    await waitUntil(() => logic.state.playerButtonMountPoint != null);

    const mountPoint = logic.state.mountPoint;
    expect(mountPoint?.id).toBe(REACT_ROOTS.youtubeInterface);
    expect(player.nextElementSibling).toBe(mountPoint);
    expect(mountPoint?.style.width).toBe("100%");
    expect(mountPoint?.getAttribute("data-memex-youtube-runtime-version")).toBe(
      "1.0.0",
    );

    const button = logic.state.playerButtonMountPoint;
    expect(button?.id).toBe(PLAYER_BUTTON_CONTAINER_ID);
    expect(button?.classList.contains("ytp-time-wrapper")).toBe(true);
    expect(button?.parentElement?.id).toBe(PLAYER_BUTTON_WRAPPER_ID);
    expect(button?.parentElement?.className).toBe("ytp-chapter-container");
    expect(button?.parentElement?.parentElement).toBe(leftControls);
    expect(document.querySelectorAll(MAIN_ROOT_SELECTOR)).toHaveLength(1);
    await logic.cleanup();
  });

  it("removes the player button when the global UI is not ready", async () => {
    addDesktopPlayer();
    const injection = createInjection();
    const { logic, globalState } = injection;
    await startWithPlayer(injection);
    await waitUntil(() => logic.state.playerButtonMountPoint != null);

    globalState.loadState = "running";
    logic.syncMountPoints();

    expect(logic.state.playerButtonMountPoint).toBeNull();
    expect(document.getElementById(PLAYER_BUTTON_WRAPPER_ID)).toBeNull();
    await logic.cleanup();
  });

  it("uses the default settings when nothing is stored", async () => {
    addDesktopPlayer();
    const injection = createInjection();
    injection.player!.media.rate = 1.8;

    await startWithPlayer(injection);

    expect(injection.logic.state.isInterfaceVisible).toBe(true);
    expect(injection.logic.state.playbackSpeed).toBe(1.75);
    expect(injection.player!.setPlaybackRate).not.toHaveBeenCalled();
    await injection.logic.cleanup();
  });

  it("reports a settings load failure and does not mount", async () => {
    addDesktopPlayer();
    const injection = createInjection();
    const failure = new Error("storage failed");
    injection.settingsModule.getLocalSetting.mockRejectedValue(failure);

    await injection.logic.initialize();
    await waitUntil(() => injection.eventsOfType("showError").length > 0);

    expect(injection.errorEvents.emitDetached).toHaveBeenCalledWith({
      type: "captureError",
      error: failure,
      options: {
        context: "youtube-load-player-settings",
        errorClass: "red",
      },
    });
    expect(injection.eventsOfType("showError")).toEqual([
      {
        type: "showError",
        errorCategory: "red",
        message: "Could not load the Memex YouTube player settings.",
      },
    ]);
    await sleep(20);
    expect(injection.video.findFirstVideoPlayer).not.toHaveBeenCalled();
    expect(document.querySelector(MAIN_ROOT_SELECTOR)).toBeNull();
    await injection.logic.cleanup();
  });

  it("logs a settings failure after cleanup but does not show it", async () => {
    addDesktopPlayer();
    const injection = createInjection();
    const read = deferred<unknown>();
    injection.settingsModule.getLocalSetting.mockReturnValueOnce(read.promise);

    await injection.logic.initialize();
    await injection.logic.cleanup();
    read.reject(new Error("storage failed"));
    await sleep(0);

    expect(injection.errorEvents.emitDetached).toHaveBeenCalledWith(
      expect.objectContaining({ type: "captureError" }),
    );
    expect(injection.eventsOfType("showError")).toEqual([]);
  });

  for (const [name, stop] of [
    [
      "a disconnect",
      (injection: ReturnType<typeof createInjection>) =>
        injection.logic.disconnectInjection(),
    ],
    [
      "a content script unload",
      (injection: ReturnType<typeof createInjection>) =>
        injection.events.emit({ type: "unloadContentScript" } as never),
    ],
  ] as const) {
    it(`does not mount after ${name} that comes after the settings load`, async () => {
      const observers = installMutationObserverFake();
      addDesktopPlayer();
      const injection = createInjection({
        localSettings: { [PLAYBACK_SPEED_KEY]: 1.75 },
      });
      // The settings load sets the speed and then gives its result in a
      // later microtask. The stop comes between the two.
      const unsubscribe = injection.logic.subscribe(() => {
        if (injection.logic.state.playbackSpeed === 1.75) {
          unsubscribe();
          queueMicrotask(() => stop(injection));
        }
      });

      await injection.logic.initialize();
      await sleep(20);

      expect(injection.logic.state.playbackSpeed).toBe(1.75);
      expect(document.querySelectorAll(MAIN_ROOT_SELECTOR)).toHaveLength(0);
      expect(observers.connected()).toEqual([]);
      await injection.logic.cleanup();
    });
  }

  it("removes the UI and the video listeners on cleanup", async () => {
    addDesktopPlayer();
    const injection = createInjection();
    const { logic, events, player } = injection;
    await startWithPlayer(injection);
    await waitUntil(() => logic.state.playerButtonMountPoint != null);

    await logic.cleanup();

    expect(document.querySelector(MAIN_ROOT_SELECTOR)).toBeNull();
    expect(document.getElementById(PLAYER_BUTTON_CONTAINER_ID)).toBeNull();
    expect(document.getElementById(PLAYER_BUTTON_WRAPPER_ID)).toBeNull();
    expect(player!.removeListeners).toHaveBeenCalled();

    const searches = injection.video.findFirstVideoPlayer.mock.calls.length;
    const emittedCount = injection.emitted.length;
    events.emit({ type: "page_urlChanged" } as never);
    events.emit({
      type: "youtubeTimestampReferenceRequested",
      routing: "new-note",
    } as never);
    await sleep(20);
    expect(injection.video.findFirstVideoPlayer).toHaveBeenCalledTimes(
      searches,
    );
    expect(injection.emitted).toHaveLength(emittedCount + 2);
  });

  it("does not mount on a page that is not a YouTube video", async () => {
    addDesktopPlayer();
    const injection = createInjection({
      viewerSourceUrl: "https://example.com/article",
    });

    expect(injection.logic.state.isYoutubePage).toBe(false);
    await injection.logic.initialize();
    await sleep(20);

    expect(injection.settingsModule.getLocalSetting).not.toHaveBeenCalled();
    expect(injection.video.findFirstVideoPlayer).not.toHaveBeenCalled();
    expect(document.querySelector(MAIN_ROOT_SELECTOR)).toBeNull();
    await injection.logic.cleanup();
  });

  it("mounts again after the page removes the main mount point", async () => {
    const observers = installMutationObserverFake();
    const { player } = addDesktopPlayer();
    const injection = createInjection();
    const { logic } = injection;
    await startWithPlayer(injection);
    const firstMountPoint = logic.state.mountPoint!;

    firstMountPoint.remove();
    observers.deliver({
      target: document.body,
      removedNodes: [firstMountPoint],
    });

    await waitUntil(
      () =>
        logic.state.mountPoint != null &&
        logic.state.mountPoint !== firstMountPoint,
    );
    expect(player.nextElementSibling).toBe(logic.state.mountPoint);
    expect(document.querySelectorAll(MAIN_ROOT_SELECTOR)).toHaveLength(1);
    await logic.cleanup();
    expect(observers.connected()).toEqual([]);
  });

  it("does not check the mount points again for its own changes", async () => {
    const observers = installMutationObserverFake();
    addDesktopPlayer();
    const injection = createInjection();
    const { logic } = injection;
    await startWithPlayer(injection);
    await waitUntil(() => logic.state.playerButtonMountPoint != null);
    const checks = () =>
      injection.webExtension.getManifestVersion.mock.calls.length;
    const before = checks();
    const chapterButton = document.createElement("div");
    chapterButton.id = CHAPTER_SUMMARIZE_CONTAINER_ID;

    observers.deliver({
      target: logic.state.mountPoint!,
      addedNodes: [document.createElement("section")],
    });
    observers.deliver({ target: document.body, addedNodes: [chapterButton] });
    observers.deliver({ target: document.body, removedNodes: [chapterButton] });
    await sleep(250);
    expect(checks()).toBe(before);

    observers.deliver({
      target: document.body,
      addedNodes: [chapterButton, document.createElement("section")],
    });
    await waitUntil(() => checks() > before);
    await logic.cleanup();
  });

  it("does not check again for a main mount point that it removed itself", async () => {
    const observers = installMutationObserverFake();
    addDesktopPlayer();
    const duplicate = document.createElement("div");
    duplicate.id = REACT_ROOTS.youtubeInterface;
    duplicate.setAttribute("data-memex-youtube-runtime-version", "1.0.0");
    const extra = document.createElement("div");
    extra.id = REACT_ROOTS.youtubeInterface;
    document.body.append(duplicate, extra);
    const injection = createInjection();
    const { logic } = injection;
    await startWithPlayer(injection);
    expect(extra.isConnected).toBe(false);
    const checks = () =>
      injection.webExtension.getManifestVersion.mock.calls.length;
    const before = checks();

    observers.deliver({ target: document.body, removedNodes: [extra] });
    await sleep(250);
    expect(checks()).toBe(before);

    observers.deliver({ target: document.body, removedNodes: [extra] });
    await waitUntil(() => checks() > before);
    await logic.cleanup();
  });

  it("replaces its mutation observer when the page URL changes", async () => {
    const observers = installMutationObserverFake();
    addDesktopPlayer();
    const injection = createInjection();
    await startWithPlayer(injection);
    const [first] = observers.connected();

    injection.events.emit({ type: "page_urlChanged" } as never);
    await waitUntil(() => injection.logic.state.hasVideoPlayer);

    expect(observers.connected()).toHaveLength(1);
    expect(observers.connected()[0]).not.toBe(first);
    await injection.logic.cleanup();
  });

  it("removes duplicate main mount points and keeps one", async () => {
    const { player } = addDesktopPlayer();
    const stale = document.createElement("div");
    stale.id = REACT_ROOTS.youtubeInterface;
    stale.append(document.createElement("p"));
    const duplicate = document.createElement("div");
    duplicate.id = REACT_ROOTS.youtubeInterface;
    document.body.append(stale, duplicate);
    const injection = createInjection({ player: null });

    await injection.logic.initialize();
    await waitUntil(() => injection.logic.state.mountPoint != null);

    const roots = document.querySelectorAll(MAIN_ROOT_SELECTOR);
    expect(roots).toHaveLength(1);
    expect(player.nextElementSibling).toBe(injection.logic.state.mountPoint);
    expect(stale.isConnected).toBe(false);
    await injection.logic.cleanup();
  });

  it("reuses a main mount point of the same runtime version", async () => {
    addDesktopPlayer();
    const existing = document.createElement("div");
    existing.id = REACT_ROOTS.youtubeInterface;
    existing.setAttribute("data-memex-youtube-runtime-version", "1.0.0");
    existing.append(document.createElement("p"));
    document.body.append(existing);
    const injection = createInjection();

    await startWithPlayer(injection);

    expect(injection.logic.state.mountPoint).toBe(existing);
    expect(existing.childElementCount).toBe(0);
    await injection.logic.cleanup();
  });

  it("uses the viewer action bar mount point when it is connected", async () => {
    const actionBar = document.createElement("div");
    document.body.append(actionBar);
    const injection = createInjection({
      viewerActionBarMountPoint: actionBar,
    });

    await startWithPlayer(injection);

    expect(injection.logic.state.mountPoint).toBe(actionBar);
    expect(actionBar.style.width).toBe("100%");
    expect(document.querySelector(MAIN_ROOT_SELECTOR)).toBeNull();
    await injection.logic.cleanup();
  });

  it("follows a new viewer source when the inputs change", async () => {
    const actionBar = document.createElement("div");
    document.body.append(actionBar);
    const injection = createInjection();
    const { logic } = injection;
    await startWithPlayer(injection);
    const inputs = {
      events: injection.events,
      viewerSourceUrl: "https://example.com/article",
      viewerActionBarMountPoint: undefined as HTMLElement | undefined,
    };

    logic.receiveInputs(inputs as never);
    expect(logic.state.isYoutubePage).toBe(false);

    logic.receiveInputs({
      ...inputs,
      viewerActionBarMountPoint: actionBar,
    } as never);
    expect(logic.state.mountPoint).toBe(actionBar);
    await logic.cleanup();
  });

  it("removes the UI when the content script unloads", async () => {
    addDesktopPlayer();
    const injection = createInjection();
    const { logic, events } = injection;
    await startWithPlayer(injection);

    events.emit({ type: "unloadContentScript" } as never);

    expect(document.querySelector(MAIN_ROOT_SELECTOR)).toBeNull();
    expect(logic.state.mountPoint).toBeNull();
    expect(injection.player!.removeListeners).toHaveBeenCalled();
    await logic.cleanup();
  });

  it("starts a new video session when the page URL changes", async () => {
    addDesktopPlayer();
    const injection = createInjection();
    const { logic, events } = injection;
    await startWithPlayer(injection);
    logic.updateRange([10, 20]);

    events.emit({ type: "page_urlChanged" } as never);

    expect(logic.state.timelineSelection).toEqual([]);
    expect(logic.state.hasVideoPlayer).toBe(false);
    await waitUntil(() => logic.state.hasVideoPlayer);
    expect(injection.video.findFirstVideoPlayer).toHaveBeenCalledTimes(2);
    await logic.cleanup();
  });

  it("disconnects and connects the injection again", async () => {
    addDesktopPlayer();
    const injection = createInjection();
    const { logic } = injection;
    await startWithPlayer(injection);

    logic.disconnectInjection();
    expect(document.querySelector(MAIN_ROOT_SELECTOR)).toBeNull();

    const disconnect = logic.connectInjection();
    expect(disconnect).toBe(logic.disconnectInjection);
    await waitUntil(() => logic.state.mountPoint != null);
    expect(document.querySelectorAll(MAIN_ROOT_SELECTOR)).toHaveLength(1);
    await logic.cleanup();
  });
});

describe("YouTubeInjectionLogic mobile mount points", () => {
  afterEach(() => {
    clearDocument();
    vi.restoreAllMocks();
  });

  function addMobilePlayer() {
    const app = document.createElement("div");
    app.id = "app";
    const playerContainer = document.createElement("div");
    playerContainer.id = "player-container-id";
    app.append(playerContainer);
    document.body.append(app);
    return { app, playerContainer };
  }

  it("mounts below the player and publishes the speed anchor", async () => {
    const { playerContainer } = addMobilePlayer();
    const injection = createInjection({ mobile: true });
    const { logic } = injection;

    await logic.initialize();
    await waitUntil(() => logic.state.mobileSpeedControlAnchor != null);

    const mountPoint = logic.state.mountPoint;
    expect(mountPoint?.id).toBe(REACT_ROOTS.youtubeInterface);
    expect(playerContainer.nextElementSibling).toBe(mountPoint);
    expect(mountPoint?.classList.contains("youtube-injection")).toBe(true);
    const anchor = logic.state.mobileSpeedControlAnchor;
    expect(anchor?.id).toBe(MOBILE_SPEED_CONTROL_CONTAINER_ID);
    expect(playerContainer.previousElementSibling).toBe(anchor);
    expect(document.body.style.display).toBe("flex");
    expect(logic.state.playerButtonMountPoint).toBeNull();
    expect(injection.settingsModule.getLocalSetting).not.toHaveBeenCalledWith(
      INTERFACE_VISIBLE_KEY,
    );

    await logic.cleanup();
    expect(document.body.style.display).toBe("");
    expect(
      document.getElementById(MOBILE_SPEED_CONTROL_CONTAINER_ID),
    ).toBeNull();
  });

  it("publishes the mobile mount point only after two animation frames", async () => {
    addMobilePlayer();
    const frames = new Map<number, FrameRequestCallback>();
    let nextFrame = 0;
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      nextFrame += 1;
      frames.set(nextFrame, callback);
      return nextFrame;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation((frame) => {
      frames.delete(frame);
    });
    const runFrames = () => {
      const pending = [...frames.values()];
      frames.clear();
      for (const callback of pending) callback(0);
    };
    const injection = createInjection({ mobile: true });
    const { logic } = injection;

    await startWithPlayer(injection);
    await waitUntil(() => frames.size > 0);
    expect(frames.size).toBe(1);
    expect(logic.state.mountPoint).toBeNull();

    runFrames();
    expect(logic.state.mountPoint).toBeNull();
    expect(frames.size).toBe(1);
    runFrames();
    expect(logic.state.mountPoint?.id).toBe(REACT_ROOTS.youtubeInterface);
    expect(logic.state.mobileSpeedControlAnchor?.id).toBe(
      MOBILE_SPEED_CONTROL_CONTAINER_ID,
    );

    await logic.cleanup();
    expect(frames.size).toBe(0);
  });

  it("cancels the pending publish frames on cleanup", async () => {
    addMobilePlayer();
    const cancel = vi.spyOn(window, "cancelAnimationFrame");
    vi.spyOn(window, "requestAnimationFrame").mockImplementation(() => 7);
    const injection = createInjection({ mobile: true });

    await startWithPlayer(injection);
    cancel.mockClear();
    await injection.logic.cleanup();

    expect(cancel).toHaveBeenCalledWith(7);
  });

  it("hides the YouTube app until the mobile player loads", async () => {
    const app = document.createElement("div");
    app.id = "app";
    document.body.append(app);
    const injection = createInjection({ mobile: true, player: null });

    await injection.logic.initialize();
    await waitUntil(() => app.style.opacity === "0");
    expect(app.style.pointerEvents).toBe("none");
    expect(document.querySelector(MAIN_ROOT_SELECTOR)).toBeNull();

    await injection.logic.cleanup();
    expect(app.style.opacity).toBe("");
  });
});
