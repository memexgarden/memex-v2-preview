import type { SelectorEntity } from "@app/common/features/page-interactions/types";
import { mapUserTimedSelectorContentIdDeterministic } from "@app/common/features/core/utils/content/content-id-policy";
import type { VideoPlayer } from "@/features/video/types";
import type { YoutubeInjectionPage } from "./youtube-injection-page";
import type { YouTubeInjectionCore } from "./youtube-injection-types";
import type { YoutubeVideoCache } from "./youtube-video-cache";

/**
 * Takes a screenshot of the video, caches it as an unsaved selector with its
 * image, opens a new note for it and uploads the image.
 */
export async function takeYoutubeSnapshot(
  ctx: Pick<
    YouTubeInjectionCore,
    "deps" | "getState" | "setState" | "getSignal" | "getInputs" | "executeTask"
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
  },
) {
  if (ctx.page.getViewerIntegration() || !ctx.page.isYoutubePage()) {
    ctx.deps.globalLogic.showFullScreenOverlay(
      "extension-only-feature",
      undefined,
      "shadow-root",
    );
    return;
  }

  const signal = ctx.getSignal();
  let taskFailure: { error: unknown } | undefined;
  await ctx.executeTask("takeSnapshotLoad", async () => {
    try {
      const player = ctx.getPlayer();
      const currentContent = ctx.page.getCurrentContentEntity();
      if (!player || !currentContent) {
        return;
      }

      const contentId = currentContent.id;
      const externalId =
        currentContent.external_id ??
        ctx.videoCache.getVideoMetadata()?.videoId;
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
      const screenshot = await player.getScreenshot();
      if (signal.aborted || !screenshot) {
        return;
      }

      const settings = ctx.deps.globalLogic.plugins.settings.state.settings;
      const color = settings?.highlightColors.localConfig.defaultColor ?? 1;

      const userId = ctx.deps.globalLogic.state.user?.id;
      if (!userId) {
        throw new Error("User must be authenticated to save screenshots");
      }

      const imageId = await ctx.deps.globalLogic.generateImageContentId(
        screenshot.base64,
      );
      const selectorId = await mapUserTimedSelectorContentIdDeterministic({
        externalId,
        selectorType: "video_screenshot",
        startTime,
        ...(endTime != null ? { endTime } : {}),
      });
      if (signal.aborted) {
        return;
      }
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
      ctx.deps.globalLogic.addContentEntitiesToCache([selector]);

      const dataUrl = `data:${screenshot.mimeType};base64,${screenshot.base64}`;
      ctx.deps.globalLogic.addContentEntitiesToCache([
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
      ctx.setState({ takeSnapshotLoadState: "success" });
      void ctx.deps.bgModules.imageSupport
        .uploadImage({
          id: imageId,
          bytes: screenshot.base64,
          mimeType: screenshot.mimeType,
          skipContentEntitySave: true,
          description: "",
          fileName: imageId,
          isReference: true,
          sourceUrl,
          sourceTitle,
        })
        .catch((error) => {
          // oxlint-disable-next-line architecture/logic-signal -- Rule W: the screenshot upload is a user write, so its failure must reach the user also after cleanup.
          ctx.getInputs().events.emitDetached({
            type: "showError",
            errorCategory: "red",
            message:
              "Error uploading screenshot: " +
              (error instanceof Error ? error.message : String(error)),
          });
        });
    } catch (error) {
      taskFailure = { error };
      throw error;
    }
  });
  if (taskFailure) throw taskFailure.error;
}
