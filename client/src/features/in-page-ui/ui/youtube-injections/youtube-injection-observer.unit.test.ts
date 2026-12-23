// @vitest-environment happy-dom
import type { DetachedWindowAPI } from "happy-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CHAPTER_SUMMARIZE_CONTAINER_ID,
  REACT_ROOTS,
  YOUTUBE_RUNTIME_VERSION_ATTRIBUTE,
} from "./constants";
import {
  addDesktopPlayer,
  clearDocument,
  createInjection,
  deferred,
  installMutationObserverFake,
  PLAYBACK_SPEED_KEY,
  startWithPlayer,
  waitUntil,
  type TestInjection,
  WATCH_URL,
} from "./test-youtube-injection";

declare const happyDOM: DetachedWindowAPI;

const MAIN_ROOT_SELECTOR = `#${REACT_ROOTS.youtubeInterface}`;

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Counts the mount point checks: each one reads the runtime version. */
function countChecks(injection: TestInjection) {
  return () => injection.webExtension.getManifestVersion.mock.calls.length;
}

/** Waits past the observer debounce and tells if a check ran. */
async function checksAfterDebounce(injection: TestInjection) {
  const checks = countChecks(injection);
  const before = checks();
  await sleep(250);
  return checks() - before;
}

describe("YouTubeInjectionLogic page observer", () => {
  afterEach(() => {
    clearDocument();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("watches the child lists of the whole page body", async () => {
    const observers = installMutationObserverFake();
    const { player } = addDesktopPlayer();
    const watchPage = document.createElement("div");
    document.body.append(watchPage);
    watchPage.append(player);
    const injection = createInjection();
    const { logic } = injection;
    await startWithPlayer(injection);

    const [observer] = observers.connected();
    expect(observer.target).toBe(document.body);
    expect(observer.options).toEqual({ childList: true, subtree: true });

    const firstMountPoint = logic.state.mountPoint!;
    expect(firstMountPoint.parentElement).toBe(watchPage);
    firstMountPoint.remove();
    observers.deliver({ target: watchPage, removedNodes: [firstMountPoint] });

    await waitUntil(
      () =>
        logic.state.mountPoint != null &&
        logic.state.mountPoint !== firstMountPoint,
    );
    expect(player.nextElementSibling).toBe(logic.state.mountPoint);
    await logic.cleanup();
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

  it("does not check again for an old runtime mount point that it replaced", async () => {
    const observers = installMutationObserverFake();
    const { player } = addDesktopPlayer();
    const stale = document.createElement("div");
    stale.id = REACT_ROOTS.youtubeInterface;
    stale.setAttribute(YOUTUBE_RUNTIME_VERSION_ATTRIBUTE, "0.9.0");
    player.after(stale);
    const injection = createInjection();
    const { logic } = injection;
    await startWithPlayer(injection);

    const mountPoint = logic.state.mountPoint!;
    expect(stale.isConnected).toBe(false);
    expect(player.nextElementSibling).toBe(mountPoint);
    observers.deliver({
      target: document.body,
      removedNodes: [stale],
      addedNodes: [mountPoint],
    });
    expect(await checksAfterDebounce(injection)).toBe(0);
    await logic.cleanup();
  });

  it("does not check again when it moves its main mount point back", async () => {
    const observers = installMutationObserverFake();
    const { player } = addDesktopPlayer();
    const injection = createInjection();
    const { logic } = injection;
    await startWithPlayer(injection);
    const mountPoint = logic.state.mountPoint!;
    const elsewhere = document.createElement("div");
    document.body.append(elsewhere);

    elsewhere.append(mountPoint);
    observers.deliver({ target: document.body, removedNodes: [mountPoint] });
    observers.deliver({ target: elsewhere, addedNodes: [mountPoint] });
    await waitUntil(() => player.nextElementSibling === mountPoint);

    observers.deliver({ target: elsewhere, removedNodes: [mountPoint] });
    observers.deliver({ target: document.body, addedNodes: [mountPoint] });
    expect(await checksAfterDebounce(injection)).toBe(0);
    expect(logic.state.mountPoint).toBe(mountPoint);
    await logic.cleanup();
  });
});

describe("YouTubeInjectionLogic mobile page observer", () => {
  afterEach(() => {
    clearDocument();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("does not check again when it moves its mobile mount point below the player", async () => {
    const observers = installMutationObserverFake();
    const app = document.createElement("div");
    const playerContainer = document.createElement("div");
    playerContainer.id = "player-container-id";
    app.append(playerContainer);
    document.body.append(app);
    const injection = createInjection({ mobile: true });
    const { logic } = injection;
    await logic.initialize();
    await waitUntil(() => logic.state.mountPoint != null);
    const mountPoint = logic.state.mountPoint!;

    document.body.append(mountPoint);
    observers.deliver({ target: app, removedNodes: [mountPoint] });
    await waitUntil(() => playerContainer.nextElementSibling === mountPoint);

    observers.deliver({ target: document.body, removedNodes: [mountPoint] });
    expect(await checksAfterDebounce(injection)).toBe(0);
    await logic.cleanup();
  });

  it("does not check again when it moves its mobile mount point back to the body", async () => {
    const observers = installMutationObserverFake();
    const injection = createInjection({ mobile: true });
    const { logic } = injection;
    await logic.initialize();
    await waitUntil(() => logic.state.mountPoint != null);
    const mountPoint = logic.state.mountPoint!;
    expect(mountPoint.parentElement).toBe(document.body);
    const wrapper = document.createElement("div");
    document.body.append(wrapper);

    wrapper.append(mountPoint);
    observers.deliver({ target: document.body, removedNodes: [mountPoint] });
    await waitUntil(() => mountPoint.parentElement === document.body);

    observers.deliver({ target: wrapper, removedNodes: [mountPoint] });
    expect(await checksAfterDebounce(injection)).toBe(0);
    await logic.cleanup();
  });
});

describe("YouTubeInjectionLogic invalid runtime context", () => {
  const startUrl = window.location.href;
  afterEach(() => {
    happyDOM.setURL(startUrl);
    clearDocument();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  /** The extension page itself, where the runtime context can end. */
  function createPageInjection() {
    happyDOM.setURL(WATCH_URL);
    return createInjection({ viewerSourceUrl: undefined });
  }

  it("does not start when the runtime context is already invalid", async () => {
    const observers = installMutationObserverFake();
    addDesktopPlayer();
    const injection = createPageInjection();
    injection.webExtension.isRuntimeContextInvalidated.mockReturnValue(true);

    await injection.logic.initialize();
    await sleep(20);

    expect(injection.settingsModule.getLocalSetting).not.toHaveBeenCalled();
    expect(document.querySelector(MAIN_ROOT_SELECTOR)).toBeNull();
    expect(observers.connected()).toEqual([]);
    await injection.logic.cleanup();
  });

  it("stops when the runtime context ends during the settings load", async () => {
    const observers = installMutationObserverFake();
    addDesktopPlayer();
    const injection = createPageInjection();
    const { logic, settingsModule, webExtension } = injection;
    const speed = deferred<unknown>();
    settingsModule.getLocalSetting.mockImplementation(async (key: string) =>
      key === PLAYBACK_SPEED_KEY ? speed.promise : false,
    );

    await logic.initialize();
    await waitUntil(
      () => settingsModule.getLocalSetting.mock.calls.length === 2,
    );
    webExtension.isRuntimeContextInvalidated.mockReturnValue(true);
    speed.resolve(2);
    await sleep(20);

    expect(logic.state.isInterfaceVisible).toBe(true);
    expect(logic.state.playbackSpeed).toBe(1);
    expect(document.querySelector(MAIN_ROOT_SELECTOR)).toBeNull();
    expect(observers.connected()).toEqual([]);
    await logic.cleanup();
  });

  it("does not mount again after the runtime context ends", async () => {
    const observers = installMutationObserverFake();
    addDesktopPlayer();
    const injection = createPageInjection();
    const { logic } = injection;
    await startWithPlayer(injection);
    const mountPoint = logic.state.mountPoint!;
    injection.webExtension.isRuntimeContextInvalidated.mockReturnValue(true);

    mountPoint.remove();
    observers.deliver({ target: document.body, removedNodes: [mountPoint] });
    await sleep(250);

    expect(document.querySelector(MAIN_ROOT_SELECTOR)).toBeNull();
    expect(observers.connected()).toEqual([]);
    await logic.cleanup();
  });
});
