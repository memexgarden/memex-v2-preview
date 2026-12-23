// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { ImageReferencePillPlugin } from "./image-reference-pill-plugin";
import { retryYoutubeScreenshotEffect } from "./youtube-screenshot-retry";

function setup() {
  const upload = Promise.withResolvers<{ success: boolean }>();
  const player = {
    setCurrentTime: vi.fn(),
    getCurrentTime: () => 0,
    getScreenshot: vi.fn(async () => ({
      base64: "aW1hZ2U=",
      mimeType: "image/png",
    })),
  };
  const findFirstVideoPlayer = vi.fn(async (): Promise<unknown> => player);
  const uploadImage = vi.fn((_image: unknown) => upload.promise);
  const captured = vi.fn();
  const shown = vi.fn();
  const image = new ImageReferencePillPlugin({});
  const deps = {
    services: { video: { findFirstVideoPlayer } },
    bgModules: {
      imageSupport: { uploadImage },
      errorHandling: { events: { emitDetached: captured } },
    },
    events: { emitDetached: shown },
  };
  const retry = () =>
    image.runScreenshotRetry(() =>
      retryYoutubeScreenshotEffect({
        deps: deps as never,
        image,
        imageId: "image-1",
        fileName: "image-1",
        screenshotTime: undefined,
      }),
    );
  return {
    captured,
    findFirstVideoPlayer,
    image,
    player,
    retry,
    shown,
    upload,
    uploadImage,
  };
}

function expectOneReport(test: ReturnType<typeof setup>, error: Error): void {
  expect(test.captured.mock.calls).toEqual([
    [
      {
        type: "captureError",
        error,
        options: { context: "editor:retry-screenshot", errorClass: "red" },
      },
    ],
  ]);
  expect(test.shown.mock.calls).toEqual([
    [
      {
        type: "showError",
        errorCategory: "red",
        message: `Error regenerating screenshot: ${error.message}`,
      },
    ],
  ]);
}

describe("retryYoutubeScreenshotEffect", () => {
  it("shows the new screenshot and uploads it", async () => {
    const test = setup();
    test.upload.resolve({ success: true });
    await test.retry();

    expect(test.uploadImage).toHaveBeenCalledExactlyOnceWith({
      id: "image-1",
      bytes: "aW1hZ2U=",
      mimeType: "image/png",
      skipContentEntitySave: true,
      description: "",
      fileName: "image-1",
      isReference: true,
      sourceUrl: window.location.href,
      sourceTitle: document.title,
    });
    expect(test.image.state).toMatchObject({
      imageSrc: "data:image/png;base64,aW1hZ2U=",
      imageLoadFailed: false,
      isImageLoading: false,
      retryScreenshotState: "success",
    });
    expect(test.captured).not.toHaveBeenCalled();
    expect(test.shown).not.toHaveBeenCalled();
  });

  it("uploads the screenshot when the pill closes during the capture", async () => {
    const test = setup();
    const screenshot = Promise.withResolvers<{
      base64: string;
      mimeType: string;
    }>();
    test.player.getScreenshot.mockReturnValue(screenshot.promise);
    test.upload.resolve({ success: true });

    const retrying = test.retry();
    await vi.waitFor(() =>
      expect(test.player.getScreenshot).toHaveBeenCalledOnce(),
    );
    await test.image.cleanup();
    screenshot.resolve({ base64: "aW1hZ2U=", mimeType: "image/png" });
    await retrying;

    await vi.waitFor(() => expect(test.uploadImage).toHaveBeenCalledOnce());
    expect(test.captured).not.toHaveBeenCalled();
  });

  it("reports a failed upload one time, also after the pill closes", async () => {
    for (const closeDuringUpload of [false, true]) {
      const test = setup();
      const error = new Error("offline");
      const retrying = Promise.resolve(test.retry()).catch(() => undefined);
      await vi.waitFor(() => expect(test.uploadImage).toHaveBeenCalledOnce());

      if (closeDuringUpload) await test.image.cleanup();
      test.upload.reject(error);
      await retrying;

      await vi.waitFor(() => expect(test.captured).toHaveBeenCalled());
      expectOneReport(test, error);
    }
  });

  it("reports a player call that throws", async () => {
    const test = setup();
    const error = new Error("player is gone");
    test.findFirstVideoPlayer.mockImplementation(() => {
      throw error;
    });
    await Promise.resolve(test.retry()).catch(() => undefined);

    expectOneReport(test, error);
    expect(test.image.state).toMatchObject({
      imageLoadFailed: true,
      isImageLoading: false,
      retryScreenshotState: "error",
    });
    expect(test.uploadImage).not.toHaveBeenCalled();
  });
});
