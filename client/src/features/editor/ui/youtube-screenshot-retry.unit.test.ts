// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import type { ErrorHandlingBackgroundEvent } from "@/features/error-handling/logic/types";
import { createTestImageSupportBackground } from "@/features/images/logic/test-image-support-background";
import { ImageReferencePillPlugin } from "./image-reference-pill-plugin";
import { retryYoutubeScreenshotEffect } from "./youtube-screenshot-retry";

const SCREENSHOT = { base64: "aW1hZ2U=", mimeType: "image/png" };

/** The real pill, image Logic and events. The player and the server are doubles. */
function setup(answer?: () => Promise<unknown>) {
  const background = createTestImageSupportBackground({ answer });
  const player = {
    setCurrentTime: () => undefined,
    getCurrentTime: () => 0,
    getScreenshot: async () => SCREENSHOT,
  };
  const video = { findFirstVideoPlayer: async (): Promise<unknown> => player };
  const captured: ErrorHandlingBackgroundEvent[] = [];
  const errorEvents = new EventEmitter<ErrorHandlingBackgroundEvent>();
  errorEvents.listen((event) => void captured.push(event));
  const shown: ExtUIEvent[] = [];
  const events = new EventEmitter<ExtUIEvent>();
  events.listen((event) => void shown.push(event));
  const image = new ImageReferencePillPlugin({});
  const deps = {
    services: { video },
    bgModules: {
      imageSupport: background.logic,
      errorHandling: { events: errorEvents },
    },
    events,
  };
  const retry = () =>
    Promise.resolve(
      image.runScreenshotRetry(() =>
        retryYoutubeScreenshotEffect({
          deps: deps as never,
          image,
          imageId: "image-1",
          fileName: "image-1",
          screenshotTime: undefined,
        }),
      ),
    ).catch(() => undefined);
  const expectOneReport = (error: Error) => {
    expect(captured).toEqual([
      {
        type: "captureError",
        error,
        options: { context: "editor:retry-screenshot", errorClass: "red" },
      },
    ]);
    expect(shown).toEqual([
      {
        type: "showError",
        errorCategory: "red",
        message: `Error regenerating screenshot: ${error.message}`,
      },
    ]);
  };
  return {
    images: background.images,
    captured,
    expectOneReport,
    image,
    player,
    retry,
    shown,
    video,
  };
}

describe("retryYoutubeScreenshotEffect", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows the new screenshot and stores it under the image of the pill", async () => {
    const { captured, image, images, retry, shown } = setup();
    await retry();

    expect([...images.keys()]).toEqual(["image-1"]);
    expect(images.get("image-1")).toMatchObject({
      bytesBase64: SCREENSHOT.base64,
      mimeType: SCREENSHOT.mimeType,
      skipContentEntitySave: true,
      isReference: true,
      sourceUrl: window.location.href,
    });
    expect(image.state).toMatchObject({
      imageSrc: `data:${SCREENSHOT.mimeType};base64,${SCREENSHOT.base64}`,
      imageLoadFailed: false,
      isImageLoading: false,
      retryScreenshotState: "success",
    });
    expect(captured).toEqual([]);
    expect(shown).toEqual([]);
  });

  it("stores the screenshot when the pill closes during the capture", async () => {
    const { captured, image, images, player, retry } = setup();
    const started = Promise.withResolvers<void>();
    const screenshot = Promise.withResolvers<typeof SCREENSHOT>();
    player.getScreenshot = () => {
      started.resolve();
      return screenshot.promise;
    };

    void retry();
    await started.promise;
    await image.cleanup();
    expect(images.size).toBe(0);
    screenshot.resolve(SCREENSHOT);

    await vi.waitFor(() =>
      expect(images.get("image-1")).toMatchObject({
        bytesBase64: SCREENSHOT.base64,
      }),
    );
    expect(captured).toEqual([]);
  });

  it.each([
    { name: "while the pill is open", closes: false },
    { name: "after the pill closes", closes: true },
  ])("reports a refused upload one time, $name", async ({ closes }) => {
    const started = Promise.withResolvers<void>();
    const reply = Promise.withResolvers<never>();
    const { captured, expectOneReport, image, images, retry } = setup(() => {
      started.resolve();
      return reply.promise;
    });
    const error = new Error("offline");
    const retrying = retry();
    await started.promise;

    if (closes) await image.cleanup();
    reply.reject(error);
    await retrying;

    await vi.waitFor(() => expect(captured).toHaveLength(1));
    expectOneReport(error);
    expect(images.size).toBe(0);
  });

  it("reports a player call that throws", async () => {
    const { expectOneReport, image, images, retry, video } = setup();
    const error = new Error("player is gone");
    video.findFirstVideoPlayer = () => {
      throw error;
    };
    await retry();

    expectOneReport(error);
    expect(image.state).toMatchObject({
      imageLoadFailed: true,
      isImageLoading: false,
      retryScreenshotState: "error",
    });
    expect(images.size).toBe(0);
  });
});
