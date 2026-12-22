// @vitest-environment happy-dom
import type { ImageUrlRuntimeConfig } from "@app/common/features/core/utils/runtime-config";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MobileBrowserServiceInterface } from "@/features/mobile-browser/types";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import { referencePopoutEvents } from "../utils/reference-popout-events";
import type { ReferenceMouseEvent } from "./contexts";
import { ImageReferencePillLogic } from "./image-reference-pill-logic";
import { ReferencePopoutLogic } from "./reference-popout-logic";
import type { ReferenceNavigation } from "./reference-navigation";

const runtimeConfig = {} as ImageUrlRuntimeConfig;
const mobileBrowser = {} as MobileBrowserServiceInterface;

function clickEvent() {
  return {
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
  } as unknown as ReferenceMouseEvent;
}

function navigationWith(contentEntities: Record<string, unknown> = {}) {
  const emitDetached = vi.fn();
  return {
    emitDetached,
    navigation: {
      state: { contentEntities },
      events: { emitDetached },
    } as unknown as ReferenceNavigation,
  };
}

describe("the image of a reference pill", () => {
  const setup = () => new ImageReferencePillLogic({}).plugins.image;

  it.each([
    ["no image source", { primaryUrl: null }, [undefined, true, false]],
    [
      "a source that loads",
      { primaryUrl: "u", primaryImageStatus: "loading" as const },
      [undefined, false, true],
    ],
    [
      "a source that is ready",
      { primaryUrl: "u", resolvedPrimaryImageSrc: "blob:1" },
      ["blob:1", false, true],
    ],
    [
      "a source that is not available",
      { primaryUrl: "u", primaryImageStatus: "unavailable" as const },
      [undefined, true, false],
    ],
    [
      "a cached image",
      { primaryUrl: "u", cachedDataUrl: "data:1" },
      ["data:1", false, false],
    ],
  ])("shows %s", (_name, params, [imageSrc, imageLoadFailed, isLoading]) => {
    const image = setup();

    image.syncImage({
      cachedDataUrl: null,
      primaryImageStatus: "ready",
      ...params,
    });

    expect(image.state).toMatchObject({
      imageSrc,
      imageLoadFailed,
      isImageLoading: isLoading,
    });
  });

  it("keeps the last image that loaded from a data URL", () => {
    const image = setup();
    image.setImageSrc("data:1");
    image.handleImageLoad();

    image.syncImage({
      cachedDataUrl: null,
      primaryUrl: "u",
      primaryImageStatus: "unavailable",
    });
    expect(image.state).toMatchObject({
      imageSrc: "data:1",
      imageLoadFailed: false,
      isImageLoading: false,
    });

    image.setImageSrc("blob:broken");
    image.handleImageError(null);
    expect(image.state.imageSrc).toBe("data:1");
    image.handleImageError(null);
    expect(image.state.imageLoadFailed).toBe(true);
  });

  it("falls back to the cached image after a load error", () => {
    const image = setup();
    image.setImageSrc("blob:broken");
    image.setImageLoadFailed(true);

    image.handleImageError("data:cached");

    expect(image.state).toMatchObject({
      imageSrc: "data:cached",
      imageLoadFailed: false,
    });
  });

  it("reports a missing source as an error only when the pill asks for it", () => {
    const image = setup();
    const missing = {
      sourceUrl: null,
      cachedDataUrl: null,
      status: "idle" as const,
    };

    image.handleResolvedImageChange({
      ...missing,
      missingSourceIsError: false,
    });
    expect(image.state.imageLoadFailed).toBe(false);
    image.handleResolvedImageChange({ ...missing, missingSourceIsError: true });
    expect(image.state.imageLoadFailed).toBe(true);
  });

  it("scrolls to the selector of an image only when it can", () => {
    const image = setup();
    const { navigation, emitDetached } = navigationWith();
    const event = clickEvent();
    const params = { contentId: "image-1", navigation, runtimeConfig };

    image.scrollToImageSelector(event, {
      ...params,
      canScrollToImageSelector: false,
    });
    expect(event.stopPropagation).not.toHaveBeenCalled();
    expect(emitDetached).not.toHaveBeenCalled();

    image.scrollToImageSelector(event, {
      ...params,
      canScrollToImageSelector: true,
    });
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(emitDetached).toHaveBeenCalledExactlyOnceWith({
      type: "scrollToHighlight",
      contentId: "image-1",
    });
  });
});

describe("the popout of a reference pill", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  async function setup() {
    const logic = new ReferencePopoutLogic({
      referencePopoutEvents,
      mobileBrowser,
    });
    await logic.initialize();
    return { logic, popout: logic.plugins.popout };
  }

  it("closes when another popout opens, and stops to listen at cleanup", async () => {
    const addListener = vi.spyOn(window, "addEventListener");
    const removeListener = vi.spyOn(window, "removeEventListener");
    const [first, second] = [await setup(), await setup()];

    first.popout.openPopout();
    first.popout.setPopoutPinned(true);
    expect(first.popout.state.showPopout).toBe(true);
    second.popout.openPopout();
    expect(first.popout.state).toMatchObject({
      showPopout: false,
      isPopoutPinned: false,
    });
    expect(second.popout.state.showPopout).toBe(true);

    await second.logic.cleanup();
    await first.logic.cleanup();
    const added = addListener.mock.calls.map(([, listener]) => listener);
    const removed = removeListener.mock.calls.map(([, listener]) => listener);
    expect(added).toHaveLength(2);
    expect(new Set(removed)).toEqual(new Set(added));
  });

  it("closes 500 ms after the last scheduled close", async () => {
    const { logic, popout } = await setup();
    popout.openPopout();
    popout.scheduleClose();
    vi.advanceTimersByTime(400);
    popout.scheduleClose();
    vi.advanceTimersByTime(499);
    expect(popout.state.showPopout).toBe(true);
    vi.advanceTimersByTime(1);
    expect(popout.state.showPopout).toBe(false);

    popout.openPopout();
    popout.scheduleClose();
    popout.clearScheduledClose();
    vi.advanceTimersByTime(1000);
    expect(popout.state.showPopout).toBe(true);
    popout.scheduleClose();
    await logic.cleanup();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("opens the chat of a chat message, and toggles for other content", async () => {
    const { logic, popout } = await setup();
    const emitDetached = vi.fn();
    const params = {
      isChatMessage: true,
      contentId: "session-1",
      chatMessageId: "12",
      events: { emitDetached } as unknown as ExtUIContextType["events"],
    };

    popout.openChatMessageOrTogglePopout(clickEvent(), params);
    popout.openChatMessageOrTogglePopout(clickEvent(), {
      ...params,
      chatMessageId: "x",
    });
    const route = {
      type: "dashboardRouteRequested",
      route: "agent-chat",
      agentSessionId: "session-1",
    };
    expect(emitDetached.mock.calls).toEqual([
      [{ ...route, messageId: 12 }],
      [route],
    ]);
    expect(popout.state.showPopout).toBe(false);

    const other = { ...params, isChatMessage: false };
    popout.openChatMessageOrTogglePopout(clickEvent(), other);
    expect(popout.state.showPopout).toBe(true);
    popout.openChatMessageOrTogglePopout(clickEvent(), other);
    expect(popout.state.showPopout).toBe(false);
    await logic.cleanup();
  });

  it("opens the previewed content and closes, when the content is loaded", async () => {
    const { logic, popout } = await setup();
    const entity = { id: "page-1" };
    const { navigation } = navigationWith({ "page-1": entity });
    const openSearchResult = vi.fn();
    const params = {
      navigation,
      runtimeConfig,
      openSearchResult,
      surface: { displayContext: "dashboard" as const },
    };
    popout.openPopout();

    popout.openPreviewContent({ ...params, contentId: "missing" });
    expect(openSearchResult).not.toHaveBeenCalled();
    expect(popout.state.showPopout).toBe(true);

    popout.openPreviewContent({ ...params, contentId: "page-1" });
    expect(openSearchResult).toHaveBeenCalledExactlyOnceWith(entity, {
      displayContext: "dashboard",
      mobileBrowser,
      globalLogic: navigation,
      runtimeConfig,
    });
    expect(popout.state.showPopout).toBe(false);
    await logic.cleanup();
  });
});
