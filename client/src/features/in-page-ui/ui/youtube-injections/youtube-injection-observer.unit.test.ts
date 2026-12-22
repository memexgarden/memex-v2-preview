// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { CHAPTER_SUMMARIZE_CONTAINER_ID, REACT_ROOTS } from "./constants";
import {
  addDesktopPlayer,
  clearDocument,
  createInjection,
  installMutationObserverFake,
  startWithPlayer,
  waitUntil,
} from "./test-youtube-injection";

const MAIN_ROOT_SELECTOR = `#${REACT_ROOTS.youtubeInterface}`;

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("YouTubeInjectionLogic page observer", () => {
  afterEach(() => {
    clearDocument();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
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
});
