// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { setupGlobalUILogicTest } from "./test-fixtures/global-ui-harness";

afterEach(() => {
  vi.useRealTimers();
});

describe("global UI overlays", () => {
  it("shows a full-screen overlay and removes it after the close animation", async () => {
    const { globalLogic } = await setupGlobalUILogicTest();

    globalLogic.showFullScreenOverlay("add-credits", { source: "test" });
    expect(globalLogic.fullScreenOverlayStore.getSnapshot()).toEqual({
      type: "add-credits",
      props: { source: "test" },
      portalContainer: "document-body",
      isClickThrough: undefined,
      dismissible: true,
      closing: false,
      lockScroll: undefined,
    });

    vi.useFakeTimers();
    globalLogic.hideFullScreenOverlay();
    expect(globalLogic.fullScreenOverlayStore.getSnapshot()?.closing).toBe(
      true,
    );
    vi.advanceTimersByTime(179);
    expect(globalLogic.fullScreenOverlayStore.getSnapshot()).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(globalLogic.fullScreenOverlayStore.getSnapshot()).toBeNull();
  });

  it("keeps a new overlay that opens while the previous one closes", async () => {
    const { globalLogic } = await setupGlobalUILogicTest();
    vi.useFakeTimers();

    globalLogic.showFullScreenOverlay("add-credits");
    globalLogic.hideFullScreenOverlay();
    globalLogic.showReadOnlyDemoAccountOverlay();
    vi.advanceTimersByTime(500);

    expect(globalLogic.fullScreenOverlayStore.getSnapshot()).toMatchObject({
      type: "read-only-demo-account",
      closing: false,
      dismissible: true,
      lockScroll: true,
    });
  });

  it("stacks registered overlays and shares their ids", async () => {
    const { globalLogic } = await setupGlobalUILogicTest();
    const close = vi.fn();

    globalLogic.registerOverlay({ id: "first", close });
    globalLogic.registerOverlay({ id: "second", close });
    globalLogic.registerOverlay({ id: "first", close });

    expect(globalLogic.state.overlayIds).toEqual(["second", "first"]);
    expect(globalLogic.getOverlayZIndex("first")).toBeGreaterThan(
      globalLogic.getOverlayZIndex("second"),
    );

    globalLogic.unregisterOverlay("first");
    expect(globalLogic.state.overlayIds).toEqual(["second"]);
    expect(close).not.toHaveBeenCalled();
  });

  it("lets Escape through when no editor has unsaved focus", async () => {
    const { globalLogic } = await setupGlobalUILogicTest();

    expect(globalLogic.shouldHandleEscape()).toBe(true);
  });

  it.each([
    { change: "another account signs in", next: { id: "second" } },
    { change: "the account signs out", next: null },
  ])("closes a dialog when $change", async ({ next }) => {
    const { globalLogic } = await setupGlobalUILogicTest();
    globalLogic.acceptAuthenticatedUser({ id: "first" } as never);
    globalLogic.showCurrentWindowTabImportOverlay();

    // The profile of the same account loads again.
    globalLogic.acceptAuthenticatedUser({ id: "first" } as never);
    expect(globalLogic.fullScreenOverlayStore.getSnapshot()).not.toBeNull();

    globalLogic.acceptAuthenticatedUser(next as never);
    expect(globalLogic.fullScreenOverlayStore.getSnapshot()).toBeNull();
  });

  it("keeps the video player open when the account changes", async () => {
    const { globalLogic } = await setupGlobalUILogicTest();
    globalLogic.acceptAuthenticatedUser({ id: "first" } as never);
    await globalLogic.openVideoMiniPlayer("dQw4w9WgXcQ");
    const player = globalLogic.fullScreenOverlayStore.getSnapshot();
    expect(player?.type).toBe("video-mini-player");

    globalLogic.acceptAuthenticatedUser({ id: "second" } as never);
    expect(globalLogic.fullScreenOverlayStore.getSnapshot()).toBe(player);
  });

  it("clears the full-screen overlay on cleanup", async () => {
    const { globalLogic } = await setupGlobalUILogicTest();

    globalLogic.showCurrentWindowTabImportOverlay();
    expect(globalLogic.fullScreenOverlayStore.getSnapshot()?.type).toBe(
      "current-window-tab-import",
    );

    await globalLogic.cleanup();
    expect(globalLogic.fullScreenOverlayStore.getSnapshot()).toBeNull();
  });
});
