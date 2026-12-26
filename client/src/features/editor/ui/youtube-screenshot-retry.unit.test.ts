import { afterEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { AccountChangedError } from "@/features/core/utils/require-current-account";
import type { ErrorHandlingBackgroundEvent } from "@/features/error-handling/logic/types";
import { ONE_PIXEL_PNG } from "@/features/global-ui-state/ui/test-fixtures/cloud-call-watch";
import { createTestImageSupportBackground } from "@/features/images/logic/test-image-support-background";
import { ImageReferencePillPlugin } from "./image-reference-pill-plugin";
import { retryYoutubeScreenshotEffect } from "./youtube-screenshot-retry";

const IMAGE_ID = "0b8f0c52-93f5-4a53-8f0e-1f6c2f4f7a21";
const SCREENSHOT = {
  base64: ONE_PIXEL_PNG.bytes,
  mimeType: ONE_PIXEL_PNG.mimeType,
};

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
  const deps = {
    services: { video },
    bgModules: {
      imageSupport: background.logic,
      errorHandling: { events: errorEvents },
    },
    events,
    getUserId: () => background.userId,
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
    filesOfNextAccount: background.filesOfNextAccount,
    signInNextAccount: background.signInNextAccount,
    files: background.files,
    savedTypes: background.savedTypes,
    screenshotFile: { name: background.pathOf(IMAGE_ID), ...ONE_PIXEL_PNG },
    holdUpload: background.holdUpload,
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
    vi.restoreAllMocks();
  });

  it("shows the new screenshot and stores it under the image of the pill", async () => {
    const { captured, files, image, retry, savedTypes, screenshotFile, shown } =
      await setup();
    await retry();

    expect(await files()).toEqual([screenshotFile]);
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
    expect(await files()).toEqual([]);
    screenshot.resolve(SCREENSHOT);

    await vi.waitFor(async () =>
      expect(await files()).toEqual([screenshotFile]),
    );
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
    expect(await files()).toEqual([]);
  });

  it("stores nothing for an account that signed in during the capture", async () => {
    const {
      expectOneReport,
      filesOfNextAccount,
      image,
      player,
      retry,
      signInNextAccount,
    } = await setup();
    const started = Promise.withResolvers<void>();
    const screenshot = Promise.withResolvers<typeof SCREENSHOT>();
    player.getScreenshot = () => {
      started.resolve();
      return screenshot.promise;
    };

    const retrying = retry();
    await started.promise;
    await signInNextAccount();
    screenshot.resolve(SCREENSHOT);
    await retrying;

    expect(await filesOfNextAccount()).toEqual([]);
    expectOneReport(new AccountChangedError());
    expect(image.state.imageLoadFailed).toBe(true);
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
    expect(await files()).toEqual([]);
  });
});
