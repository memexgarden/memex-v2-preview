import { Cause, Effect } from "effect";
import type { SelectorEntity } from "@app/common/features/page-interactions/types";
import { mapUserTimedSelectorContentIdDeterministic } from "@app/common/features/core/utils/content/content-id-policy";
import type { VideoPlayer } from "@/features/video/types";
import { reportYoutubeError } from "./youtube-error-report";
import type { YoutubeInjectionPage } from "./youtube-injection-page";
import type { YouTubeInjectionCore } from "./youtube-injection-types";
import type { YoutubeVideoCache } from "./youtube-video-cache";

type SnapshotContext = Pick<
  YouTubeInjectionCore,
  "deps" | "getState" | "getSignal" | "getInputs" | "executeTask"
> & {
  page: Pick<
    YoutubeInjectionPage,
    | "getViewerIntegration"
    | "isYoutubePage"
    | "getCurrentContentEntity"
    | "getSourceUrl"
    | "getDocument"
  >;
  videoCache: Pick<YoutubeVideoCache, "getVideoMetadata">;
  getPlayer: () => VideoPlayer | null;
};

/**
 * Uploads the image of the snapshot. Rule W: the user took the snapshot, so
 * the upload finishes and reports its failure also after the injection closed.
 */
function uploadScreenshotEffect(
  ctx: SnapshotContext,
  image: Parameters<
    SnapshotContext["deps"]["bgModules"]["imageSupport"]["uploadImage"]
  >[0],
): Effect.Effect<void> {
  return Effect.uninterruptible(
    Effect.gen(function* () {
      const upload = yield* Effect.tryPromise({
        try: () => ctx.deps.bgModules.imageSupport.uploadImage(image),
        catch: (error) => error,
      });
      if (!upload.success) {
        yield* Effect.fail(new Error("The image was not saved."));
      }
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.sync(() => {
          const error = Cause.squash(cause);
          reportYoutubeError(ctx, {
            error,
            context: "youtube-upload-screenshot",
            message:
              "Error uploading screenshot: " +
              (error instanceof Error ? error.message : String(error)),
          });
        }),
      ),
    ),
  );
}

/**
 * Takes a screenshot of the video, caches it as an unsaved selector with its
 * image, opens a new note for it and uploads the image.
 */
export async function takeYoutubeSnapshot(ctx: SnapshotContext): Promise<void> {
  if (ctx.page.getViewerIntegration() || !ctx.page.isYoutubePage()) {
    ctx.deps.globalLogic.showFullScreenOverlay(
      "extension-only-feature",
      undefined,
      "shadow-root",
    );
    return;
  }

  await ctx.executeTask("takeSnapshotLoad", () =>
    takeSnapshotEffect(ctx).pipe(
      Effect.catchDefect((defect) => Effect.fail(defect)),
      Effect.tapError((error) =>
        Effect.sync(() =>
          reportYoutubeError(ctx, {
            error,
            context: "youtube-take-snapshot",
            message: "Could not take the screenshot. Please try again.",
          }),
        ),
      ),
    ),
  );
}

function takeSnapshotEffect(
  ctx: SnapshotContext,
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const player = ctx.getPlayer();
    const currentContent = ctx.page.getCurrentContentEntity();
    if (!player || !currentContent) {
      return;
    }

    const signal = ctx.getSignal();
    const { globalLogic } = ctx.deps;
    const userId = globalLogic.state.user?.id;
    const hasAccountChanged = () => globalLogic.state.user?.id !== userId;
    const contentId = currentContent.id;
    const externalId =
      currentContent.external_id ?? ctx.videoCache.getVideoMetadata()?.videoId;
    if (!contentId) {
      return;
    }
    if (!externalId) {
      return;
    }

    const currentTime = player.getCurrentTime();
    const { timelineSelection, videoDuration } = ctx.getState();
    const [from, to] = timelineSelection;
    const startTime = currentTime ?? ((from ?? 0) / 100) * videoDuration;
    const endTime = to == null ? undefined : (to / 100) * videoDuration;
    const sourceUrl = ctx.page.getSourceUrl();
    const sourceTitle = ctx.page.getDocument().title;
    const screenshot = yield* Effect.tryPromise({
      try: () => player.getScreenshot(),
      catch: (error) => error,
    });
    if (signal.aborted || hasAccountChanged() || !screenshot) {
      return;
    }

    const settings = globalLogic.plugins.settings.state.settings;
    const color = settings?.highlightColors.localConfig.defaultColor ?? 1;

    if (!userId) {
      return yield* Effect.fail(
        new Error("User must be authenticated to save screenshots"),
      );
    }

    const imageId = yield* Effect.tryPromise({
      try: () => globalLogic.generateImageContentId(screenshot.base64),
      catch: (error) => error,
    });
    if (signal.aborted || hasAccountChanged()) return;
    const selectorId = yield* Effect.tryPromise({
      try: () =>
        mapUserTimedSelectorContentIdDeterministic({
          externalId,
          selectorType: "video_screenshot",
          startTime,
          ...(endTime != null ? { endTime } : {}),
        }),
      catch: (error) => error,
    });
    if (signal.aborted || hasAccountChanged()) return;
    const selector: SelectorEntity & { unsaved: true } = {
      id: selectorId,
      type: "selector",
      target_id: contentId,
      selector_type: "video_screenshot",
      external_id: externalId,
      start_time: startTime,
      end_time: endTime,
      image_id: imageId,
      color: color,
      created_at: Date.now(),
      updated_at: Date.now(),
      unsaved: true,
    };
    globalLogic.addContentEntitiesToCache([selector]);

    const dataUrl = `data:${screenshot.mimeType};base64,${screenshot.base64}`;
    globalLogic.addContentEntitiesToCache([
      {
        id: imageId,
        type: "image",
        source_url: dataUrl ?? undefined,
        description: "",
        created_at: Date.now(),
        updated_at: Date.now(),
      },
    ]);

    ctx.getInputs().events.emitDetached({
      type: "sidebarOpen",
      tab: "notes",
      selectorReferenceRouting: "new-note",
      initEditor: {
        "memex-reference": {
          contentId: selectorId,
        },
      },
    });
    yield* Effect.forkDetach(
      uploadScreenshotEffect(ctx, {
        id: imageId,
        bytes: screenshot.base64,
        mimeType: screenshot.mimeType,
        expectedUserId: userId,
        skipContentEntitySave: true,
        description: "",
        fileName: imageId,
        isReference: true,
        sourceUrl,
        sourceTitle,
      }),
      { startImmediately: true },
    );
  });
}
