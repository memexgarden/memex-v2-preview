import { Cause, Effect } from "effect";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import { waitForVideoFrameAtTime } from "../utils/youtube-screenshot-recovery";
import type { ImageReferencePillPlugin } from "./image-reference-pill-plugin";
import type { ReferenceMediaNavigation } from "./reference-navigation";

export interface YoutubeScreenshotRetryDeps {
  services: {
    video: Pick<ExtUIContextType["services"]["video"], "findFirstVideoPlayer">;
  };
  bgModules: {
    imageSupport: Pick<
      ExtUIContextType["bgModules"]["imageSupport"],
      "uploadImage"
    >;
    errorHandling: {
      events: Pick<
        ExtUIContextType["bgModules"]["errorHandling"]["events"],
        "emitDetached"
      >;
    };
  };
  events: Pick<ReferenceMediaNavigation["events"], "emitDetached">;
  getUserId: () => string | undefined;
}

type ScreenshotImage = Pick<
  ImageReferencePillPlugin,
  "setImageLoadFailed" | "setImageLoading" | "setImageSrc"
>;

function reportRetryFailure(
  deps: YoutubeScreenshotRetryDeps,
  error: unknown,
): void {
  deps.bgModules.errorHandling.events.emitDetached({
    type: "captureError",
    error,
    options: { context: "editor:retry-screenshot", errorClass: "red" },
  });
  deps.events.emitDetached({
    type: "showError",
    errorCategory: "red",
    message:
      "Error regenerating screenshot: " +
      (error instanceof Error ? error.message : String(error)),
  });
}

/**
 * Takes the screenshot of a YouTube reference again and uploads it.
 * Rule W: the upload and its failure report finish also after the pill closes.
 */
export function retryYoutubeScreenshotEffect({
  deps,
  image,
  imageId,
  fileName,
  screenshotTime,
}: {
  deps: YoutubeScreenshotRetryDeps;
  image: ScreenshotImage;
  imageId: string;
  fileName: string | undefined;
  screenshotTime: number | undefined;
}): Effect.Effect<void, unknown> {
  const userId = deps.getUserId();
  return Effect.uninterruptible(
    Effect.gen(function* () {
      image.setImageLoadFailed(false);
      image.setImageLoading(true);
      const player = yield* Effect.tryPromise({
        try: async () => deps.services.video.findFirstVideoPlayer(),
        catch: (error) => error,
      });
      if (!player) {
        return yield* Effect.fail(new Error("No active YouTube player found"));
      }
      if (screenshotTime != null && !Number.isNaN(screenshotTime)) {
        yield* Effect.try({
          try: () => player.setCurrentTime(screenshotTime),
          catch: (error) => error,
        });
        yield* waitForVideoFrameAtTime({ player, targetTime: screenshotTime });
      }
      const screenshot = yield* Effect.tryPromise({
        try: async () => player.getScreenshot(),
        catch: (error) => error,
      });
      if (!screenshot) {
        return yield* Effect.fail(
          new Error("Failed to capture screenshot from the player"),
        );
      }
      image.setImageSrc(
        `data:${screenshot.mimeType};base64,${screenshot.base64}`,
      );
      yield* Effect.tryPromise({
        try: () =>
          deps.bgModules.imageSupport.uploadImage({
            id: imageId,
            bytes: screenshot.base64,
            mimeType: screenshot.mimeType,
            skipContentEntitySave: true,
            description: "",
            fileName,
            isReference: true,
            sourceUrl: window.location.href,
            sourceTitle: document.title,
            ...(userId !== undefined && { expectedUserId: userId }),
          }),
        catch: (error) => error,
      });
      image.setImageLoadFailed(false);
    }).pipe(
      Effect.tapCause((cause) =>
        Effect.sync(() => {
          image.setImageLoadFailed(true);
          reportRetryFailure(deps, Cause.squash(cause));
        }),
      ),
      Effect.onExit(() => Effect.sync(() => image.setImageLoading(false))),
    ),
  );
}
