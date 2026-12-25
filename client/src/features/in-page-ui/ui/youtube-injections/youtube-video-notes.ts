import { Cause, Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type {
  MediaRangeSelectorEntity,
  SelectorEntity,
} from "@app/common/features/page-interactions/types";
import { mapUserTimedSelectorContentIdDeterministic } from "@app/common/features/core/utils/content/content-id-policy";
import {
  getOnboardingYoutubeSummaryThreadId,
  isOnboardingYoutubeVideoId,
} from "@app/common/features/core/utils/onboarding/onboarding-tutorial-urls";
import { hasConnectedAIProvider } from "@/features/ai-runtime/types";
import { getApiUrl } from "@/features/core/utils/api-url";
import type { VideoPlayer } from "@/features/video/types";
import { reportYoutubeError } from "./youtube-error-report";
import type { YoutubeInjectionPage } from "./youtube-injection-page";
import type { YouTubeInjectionCore } from "./youtube-injection-types";
import type { YoutubeVideoCache } from "./youtube-video-cache";
import { isResolvedDuration } from "./youtube-video-session";

type VideoNoteContext = Pick<
  YouTubeInjectionCore,
  "deps" | "getState" | "getSignal" | "getInputs"
> & {
  videoCache: Pick<YoutubeVideoCache, "getVideoMetadata" | "cacheVideoLocally">;
};

export type SummarizeVideoOptions = {
  adjustPrompt?: boolean;
};

type SummaryContext = VideoNoteContext & {
  page: Pick<YoutubeInjectionPage, "hasActiveAIChat">;
};

type RangeNoteContext = VideoNoteContext & {
  page: Pick<YoutubeInjectionPage, "getActiveNotesEditorId">;
  shouldBlockEmbedNote: () => boolean;
  getPlayer: () => VideoPlayer | null;
};

type RangeNoteOptions = {
  shiftKey?: boolean;
  useCurrentTime?: boolean;
  selectorReferenceRouting?: "new-note" | "last-active-editor";
};

// Shows the pre-made summary thread so new users see a summary before connecting their own AI.
function openOnboardingDemoSummary(
  ctx: Pick<YouTubeInjectionCore, "getInputs">,
) {
  ctx.getInputs().events.emitDetached({
    type: "sidebarOpen",
    route: "agent-chat",
    mode: "sidebar",
    forceOpen: true,
    skipProviderGate: true,
    threadId: getOnboardingYoutubeSummaryThreadId(getApiUrl()),
  });
  ctx.getInputs().events.emitDetached({
    type: "onboarding_completeSubsteps",
    substepIds: ["summarize-youtube"],
  });
}

/**
 * Runs an action that the user asked for. It has no signal, so a failure is
 * reported one time also when the injection closed meanwhile.
 */
function runVideoAction(
  ctx: VideoNoteContext,
  action: Effect.Effect<void, unknown>,
  report: { context: string; message: string },
): Promise<void> {
  return runBoundaryEffect(
    action.pipe(
      Effect.catchCause((cause) =>
        Effect.sync(() => {
          const error = Cause.squash(cause);
          reportYoutubeError(ctx, {
            error,
            context: report.context,
            message: report.message,
          });
        }),
      ),
    ),
  );
}

/**
 * The id of the selector for this range of the video. Null when the account
 * changed during the wait.
 */
function createRangeSelectorIdEffect(
  ctx: VideoNoteContext,
  range: { videoId: string; startTime: number; endTime: number | undefined },
): Effect.Effect<string | null, unknown> {
  return Effect.gen(function* () {
    const { globalLogic } = ctx.deps;
    const userId = globalLogic.state.user?.id;
    if (!userId) {
      return yield* Effect.fail(
        new Error("User must be authenticated to create video range selectors"),
      );
    }
    const { videoId, startTime, endTime } = range;
    const selectorId = yield* Effect.tryPromise({
      try: () =>
        mapUserTimedSelectorContentIdDeterministic({
          externalId: videoId,
          selectorType: "media_range",
          startTime,
          ...(endTime != null ? { endTime } : {}),
        }),
      catch: (error) => error,
    });
    return globalLogic.state.user?.id === userId ? selectorId : null;
  });
}

/** Opens the summary of the video, or of the selected range of it. */
export function summarizeYoutubeVideo(
  ctx: SummaryContext,
  options?: SummarizeVideoOptions,
): Promise<void> {
  return runVideoAction(ctx, summarizeYoutubeVideoEffect(ctx, options), {
    context: "youtube-summarize-video",
    message: "Could not open the video summary. Please try again.",
  });
}

function summarizeYoutubeVideoEffect(
  ctx: SummaryContext,
  options?: SummarizeVideoOptions,
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const signal = ctx.getSignal();
    const { videoDuration, timelineSelection } = ctx.getState();
    const [from, to] = timelineSelection;

    let startTime: number | undefined;
    let endTime: number | undefined;
    const hasSelectedRange = from != null && to != null;

    if (hasSelectedRange && !isResolvedDuration(videoDuration)) {
      ctx.getInputs().events.emitDetached({
        type: "showError",
        errorCategory: "red",
        message: "Video duration is still loading. Please try again.",
      });
      return;
    }

    if (hasSelectedRange && isResolvedDuration(videoDuration)) {
      startTime = (from / 100) * videoDuration;
      endTime = (to / 100) * videoDuration;
    }

    const videoMetadata = ctx.videoCache.getVideoMetadata();
    const videoId = videoMetadata?.videoId;
    if (!videoId) return;

    const settings = ctx.deps.globalLogic.plugins.settings.state.settings;
    if (
      !hasSelectedRange &&
      isOnboardingYoutubeVideoId(videoId) &&
      !hasConnectedAIProvider(settings?.aiChat.config.aiProviderConnections)
    ) {
      openOnboardingDemoSummary(ctx);
      return;
    }

    const videoEntity = ctx.videoCache.cacheVideoLocally(videoId);
    const contentId = videoEntity.id;

    const color = settings?.highlightColors.localConfig.defaultColor ?? 1;

    let selectorId: string | undefined;

    if (startTime != null) {
      const rangeSelectorId = yield* createRangeSelectorIdEffect(ctx, {
        videoId,
        startTime,
        endTime,
      });
      if (signal.aborted || rangeSelectorId == null) return;
      selectorId = rangeSelectorId;
      const selector: MediaRangeSelectorEntity & { unsaved: true } = {
        id: selectorId,
        type: "selector",
        selector_type: "media_range",
        target_id: contentId,
        external_id: videoId,
        start_time: startTime,
        end_time: endTime,
        color: color,
        text: "",
        created_at: Date.now(),
        updated_at: Date.now(),
        unsaved: true,
      };

      ctx.deps.globalLogic.addContentEntitiesToCache([selector]);
    }
    ctx.getInputs().events.emitDetached({
      type: "sidebarOpen",
      tab: "summarize",
      selectorReferenceRouting: "last-active-editor",
      initEditor: {
        "memex-reference": {
          contentId: selectorId ?? contentId,
        },
      },
      instantExecute:
        options?.adjustPrompt === true ? false : !ctx.page.hasActiveAIChat(),
    });
  });
}

/** Adds a note for the current time, or for the selected range of the video. */
export function addYoutubeNoteFromRange(
  ctx: RangeNoteContext,
  options?: RangeNoteOptions,
): Promise<void> {
  return runVideoAction(ctx, addYoutubeNoteFromRangeEffect(ctx, options), {
    context: "youtube-add-note",
    message: "Could not add the video timestamp. Try again.",
  });
}

function addYoutubeNoteFromRangeEffect(
  ctx: RangeNoteContext,
  options?: RangeNoteOptions,
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const signal = ctx.getSignal();
    if (ctx.shouldBlockEmbedNote()) {
      return;
    }

    const selectorReferenceRouting =
      options?.selectorReferenceRouting ??
      (options?.shiftKey ? "last-active-editor" : "new-note");
    // Resolve the concrete editor before async selector creation and sidebar
    // routing can move focus to the permanent new-note composer.
    const targetEditorId =
      selectorReferenceRouting === "last-active-editor"
        ? ctx.page.getActiveNotesEditorId()
        : null;

    const { videoDuration, timelineSelection } = ctx.getState();
    const [from, to] = timelineSelection;

    let startTime: number | undefined;
    let endTime: number | undefined;
    const hasSelectedRange = options?.useCurrentTime !== true && from != null;

    if (hasSelectedRange && !isResolvedDuration(videoDuration)) {
      ctx.getInputs().events.emitDetached({
        type: "showError",
        errorCategory: "red",
        message: "Video duration is still loading. Please try again.",
      });
      return;
    }

    if (hasSelectedRange && isResolvedDuration(videoDuration)) {
      startTime = (from / 100) * videoDuration;
      endTime = to == null ? undefined : (to / 100) * videoDuration;
    }

    if (startTime == null) {
      startTime = ctx.getPlayer()?.getCurrentTime();
    }
    if (startTime == null) {
      return yield* Effect.fail(
        new Error("Failed to resolve video timestamp for selector"),
      );
    }

    const videoMetadata = ctx.videoCache.getVideoMetadata();
    let videoId = videoMetadata?.videoId;
    if (!videoId) return;

    if (!ctx.deps.globalLogic.state.user) {
      ctx.getInputs().events.emitDetached({
        type: "showError",
        errorCategory: "red",
        message: "Sign in to Memex, then add the timestamp.",
      });
      return;
    }

    const videoEntity = ctx.videoCache.cacheVideoLocally(videoId);
    const contentId = videoEntity.id;
    const settings = ctx.deps.globalLogic.plugins.settings.state.settings;
    const color = settings?.highlightColors.localConfig.defaultColor ?? 1;

    const selectorId = yield* createRangeSelectorIdEffect(ctx, {
      videoId,
      startTime,
      endTime,
    });
    if (signal.aborted || selectorId == null) return;
    const selector: SelectorEntity & { unsaved: true } = {
      id: selectorId,
      type: "selector",
      selector_type: "media_range",
      target_id: contentId,
      external_id: videoId,
      start_time: startTime,
      end_time: endTime,
      color: color,
      text: "",
      created_at: Date.now(),
      updated_at: Date.now(),
      unsaved: true,
    };

    ctx.deps.globalLogic.addContentEntitiesToCache([selector]);

    if (
      hasSelectedRange &&
      startTime != null &&
      endTime != null &&
      endTime > startTime
    ) {
      ctx.getInputs().events.emitDetached({
        type: "onboarding_completeSubsteps",
        substepIds: ["range-note"],
      });
    } else if (startTime != null) {
      ctx.getInputs().events.emitDetached({
        type: "onboarding_completeSubsteps",
        substepIds: ["timestamp-note"],
      });
    }

    ctx.getInputs().events.emitDetached({
      type: "sidebarOpen",
      tab: "notes",
      selectorReferenceRouting,
      initEditor: {
        ...(targetEditorId != null ? { editorId: targetEditorId } : {}),
        "memex-reference": {
          contentId: selectorId,
        },
      },
    });
  });
}
