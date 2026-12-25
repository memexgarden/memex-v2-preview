import { afterEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import type { ErrorHandlingBackgroundEvent } from "@/features/error-handling/logic/types";
import { createTestImageSupportBackground } from "@/features/images/logic/test-image-support-background";
import { ImageReferencePillPlugin } from "./image-reference-pill-plugin";
import { retryYoutubeScreenshotEffect } from "./youtube-screenshot-retry";

const IMAGE_ID = "0b8f0c52-93f5-4a53-8f0e-1f6c2f4f7a21";
const SCREENSHOT = { base64: "aW1hZ2U=", mimeType: "image/png" };

/** The real pill, image Logic, database and events. The player is a double. */
async function setup() {
  const background = await createTestImageSupportBackground();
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
  const imageSupport = {
    uploadImage: async (
      params: Parameters<typeof background.logic.uploadImage>[0],
    ): Promise<{ success: boolean }> => background.logic.uploadImage(params),
  };
  const deps = {
    services: { video },
    bgModules: {
      imageSupport,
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
          imageId: IMAGE_ID,
          fileName: IMAGE_ID,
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
    files: background.files,
    savedTypes: background.savedTypes,
    screenshotFile: [
      background.pathOf(IMAGE_ID),
      { bytes: SCREENSHOT.base64, mimeType: SCREENSHOT.mimeType },
    ],
    holdUpload: background.holdUpload,
    captured,
    expectOneReport,
    image,
    imageSupport,
    player,
    retry,
    shown,
    video,
  };
}

describe("retryYoutubeScreenshotEffect", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("shows the new screenshot and stores it under the image of the pill", async () => {
    const { captured, files, image, retry, savedTypes, screenshotFile, shown } =
      await setup();
    await retry();

    expect([...files]).toEqual([screenshotFile]);
    expect(await savedTypes()).toEqual([]);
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
    const { captured, files, image, player, retry, screenshotFile } =
      await setup();
    const started = Promise.withResolvers<void>();
    const screenshot = Promise.withResolvers<typeof SCREENSHOT>();
    player.getScreenshot = () => {
      started.resolve();
      return screenshot.promise;
    };

    void retry();
    await started.promise;
    await image.cleanup();
    expect(files.size).toBe(0);
    screenshot.resolve(SCREENSHOT);

    await vi.waitFor(() => expect([...files]).toEqual([screenshotFile]));
    expect(captured).toEqual([]);
  });

  it.each([
    { name: "while the pill is open", closes: false },
    { name: "after the pill closes", closes: true },
  ])("reports a refused upload one time, $name", async ({ closes }) => {
    const { captured, expectOneReport, files, holdUpload, image, retry } =
      await setup();
    const upload = holdUpload();
    const error = new Error("offline");
    const retrying = retry();
    await upload.reached;

    if (closes) await image.cleanup();
    upload.fail(error);
    await retrying;

    await vi.waitFor(() => expect(captured).toHaveLength(1));
    expectOneReport(error);
    expect(files.size).toBe(0);
  });

  it("shows and reports an upload that was not accepted", async () => {
    const { expectOneReport, image, imageSupport, retry } = await setup();
    imageSupport.uploadImage = async () => ({ success: false });
    await retry();

    expectOneReport(new Error("The image was not saved."));
    expect(image.state).toMatchObject({
      imageLoadFailed: true,
      isImageLoading: false,
      retryScreenshotState: "error",
    });
  });

  it("reports a player call that throws", async () => {
    const { expectOneReport, files, image, retry, video } = await setup();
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
    expect(files.size).toBe(0);
  });
});
