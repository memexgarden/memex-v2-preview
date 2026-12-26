import { Cause, Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type { VideoPlayer } from "@/features/video/types";
import { extractYoutubeIdFromUrl } from "@app/common/features/social-media/utils/youtube-url";
import { normalizePlaybackSpeed } from "../../utils/youtube-injection-surface";
import { YOUTUBE_STORAGE_KEYS } from "../../types";
import { DEFAULT_PLAYBACK_SPEED } from "./constants";
import { reportYoutubeError } from "./youtube-error-report";
import type { YoutubeInjectionPage } from "./youtube-injection-page";
import type { YouTubeInjectionCore } from "./youtube-injection-types";

/**
 * Loads and stores the interface visibility and the playback speed, and keeps
 * the speed of the player and of the YouTube page the same. It owns the state
 * of the page speed sync.
 */
export function createYoutubePlayerSettings(
  ctx: Pick<
    YouTubeInjectionCore,
    "deps" | "getState" | "setState" | "getSignal" | "getInputs"
  > & {
    page: Pick<
      YoutubeInjectionPage,
      "isMobile" | "isYoutubePage" | "isAdShowing" | "getSourceUrl"
    >;
    getPlayer: () => VideoPlayer | null;
    getActiveVideoId: () => string | null;
    getGeneration: () => number;
    isCurrentGeneration: (generation: number) => boolean;
    stopIfRuntimeContextInvalidated: () => boolean;
    findPlayerIfDisconnected: () => void;
  },
) {
  const settingsModule = ctx.deps.bgModules.settings;
  let hasStoredSpeed = false;
  let hasSyncedPageThisSession = false;
  let lastSyncedPageRate: number | null = null;
  let pageSyncInFlight = false;
  let pendingPageSync: number | null = null;

  const readSetting = (key: string): Effect.Effect<unknown, unknown> =>
    Effect.tryPromise({
      try: () => settingsModule.getLocalSetting(key),
      catch: (error) => error,
    });

  /** Rule W: the user chose this setting, so a failed save is reported also after the injection closed. */
  const saveSetting = (key: string, value: number | boolean): void => {
    void runBoundaryEffect(
      Effect.tryPromise({
        try: () => settingsModule.setLocalSetting(key, value),
        catch: (error) => error,
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.sync(() =>
            reportYoutubeError(ctx, {
              error: Cause.squash(cause),
              context: "youtube-save-player-settings",
              message: "Could not save the Memex YouTube player settings.",
            }),
          ),
        ),
      ),
    );
  };

  const schedulePageSync = (speed: number) => {
    if (
      typeof ctx.deps.bgModules.youtubeTranscripts?.setPagePlaybackRate !==
      "function"
    ) {
      return;
    }

    if (pageSyncInFlight) {
      pendingPageSync = speed;
      return;
    }

    const generation = ctx.getGeneration();
    pageSyncInFlight = true;
    hasSyncedPageThisSession = true;
    lastSyncedPageRate = speed;

    void runBoundaryEffect(
      Effect.gen(function* () {
        let rateToSync: number | null = speed;
        while (rateToSync != null && ctx.isCurrentGeneration(generation)) {
          const rate: number = rateToSync;
          pendingPageSync = null;
          lastSyncedPageRate = rate;
          yield* Effect.tryPromise({
            try: () =>
              ctx.deps.bgModules.youtubeTranscripts.setPagePlaybackRate(rate),
            catch: (error) => error,
          });
          rateToSync = pendingPageSync;
        }
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.sync(() => {
            if (!ctx.isCurrentGeneration(generation)) return;
            hasSyncedPageThisSession = false;
            reportYoutubeError(ctx, {
              error: Cause.squash(cause),
              context: "youtube-sync-page-speed",
              message: "Could not sync the playback speed with YouTube.",
              errorClass: "yellow",
            });
          }),
        ),
        Effect.ensuring(
          Effect.sync(() => {
            if (ctx.isCurrentGeneration(generation)) {
              pageSyncInFlight = false;
            }
          }),
        ),
      ),
    );
  };

  const applyToPlayer = (options?: { forcePageSync?: boolean }) => {
    const speed = ctx.getState().playbackSpeed;
    ctx.getPlayer()?.setPlaybackRate?.(speed);
    if (!ctx.page.isYoutubePage()) {
      return;
    }
    const shouldSyncPage =
      options?.forcePageSync === true ||
      !hasSyncedPageThisSession ||
      lastSyncedPageRate !== speed;
    if (shouldSyncPage) {
      schedulePageSync(speed);
    }
  };

  return {
    hasStoredSpeed: () => hasStoredSpeed,
    applyToPlayer,

    reset: () => {
      hasStoredSpeed = false;
      hasSyncedPageThisSession = false;
      lastSyncedPageRate = null;
      pageSyncInFlight = false;
      pendingPageSync = null;
    },

    /**
     * Loads the stored settings of a new session. Gives false when the
     * session must stop.
     */
    loadEffect: (generation: number): Effect.Effect<boolean> => {
      const signal = ctx.getSignal();
      return Effect.gen(function* () {
        const storedInterfaceVisible =
          ctx.page.isMobile() ||
          (yield* readSetting(YOUTUBE_STORAGE_KEYS.isInterfaceVisible));
        if (!ctx.isCurrentGeneration(generation)) {
          return false;
        }

        const storedPlaybackSpeed = yield* readSetting(
          YOUTUBE_STORAGE_KEYS.playbackSpeed,
        );
        if (
          !ctx.isCurrentGeneration(generation) ||
          ctx.stopIfRuntimeContextInvalidated()
        ) {
          return false;
        }
        const isStoredSpeed =
          typeof storedPlaybackSpeed === "number" &&
          Number.isFinite(storedPlaybackSpeed);
        hasStoredSpeed = isStoredSpeed;

        ctx.setState({
          isInterfaceVisible:
            typeof storedInterfaceVisible === "boolean"
              ? storedInterfaceVisible
              : true,
          playbackSpeed: isStoredSpeed
            ? normalizePlaybackSpeed(storedPlaybackSpeed)
            : DEFAULT_PLAYBACK_SPEED,
        });
        return true;
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.sync(() => {
            if (signal.aborted) {
              return false;
            }
            // A newer session also stops the message below, but not this report.
            ctx.deps.bgModules.errorHandling.events.emitDetached({
              type: "captureError",
              error: Cause.squash(cause),
              options: {
                context: "youtube-load-player-settings",
                errorClass: "red",
              },
            });
            if (ctx.isCurrentGeneration(generation)) {
              ctx.getInputs().events.emitDetached({
                type: "showError",
                errorCategory: "red",
                message: "Could not load the Memex YouTube player settings.",
              });
            }
            return false;
          }),
        ),
      );
    },

    /** Takes the speed of a new player, or gives it the stored speed. */
    adoptPlayer: (player: VideoPlayer) => {
      if (hasStoredSpeed) {
        applyToPlayer();
        return;
      }
      const currentRate = player.getPlaybackRate?.();
      if (
        typeof currentRate === "number" &&
        Number.isFinite(currentRate) &&
        currentRate > 0
      ) {
        const normalizedRate = normalizePlaybackSpeed(currentRate);
        if (normalizedRate !== ctx.getState().playbackSpeed) {
          ctx.setState({ playbackSpeed: normalizedRate });
        }
      }
    },

    setPlaybackSpeed: (speed: number) => {
      if (!Number.isFinite(speed)) {
        return;
      }

      const steppedSpeed = normalizePlaybackSpeed(speed);

      hasStoredSpeed = true;
      ctx.setState({ playbackSpeed: steppedSpeed });
      applyToPlayer({ forcePageSync: true });
      ctx.findPlayerIfDisconnected();
      saveSetting(YOUTUBE_STORAGE_KEYS.playbackSpeed, steppedSpeed);
    },

    toggleInterface: () => {
      if (ctx.stopIfRuntimeContextInvalidated()) {
        return;
      }

      const isInterfaceVisible = !ctx.getState().isInterfaceVisible;
      ctx.setState({ isInterfaceVisible });
      saveSetting(YOUTUBE_STORAGE_KEYS.isInterfaceVisible, isInterfaceVisible);
    },

    /** Follows a speed change that the YouTube page made. */
    handleRateChange: (generation: number) => {
      const player = ctx.getPlayer();
      if (
        !ctx.isCurrentGeneration(generation) ||
        !player ||
        pageSyncInFlight ||
        ctx.page.isAdShowing()
      ) {
        return;
      }

      const activeVideoId = ctx.getActiveVideoId();
      if (ctx.page.isYoutubePage() && activeVideoId != null) {
        const currentUrlVideoId = extractYoutubeIdFromUrl(
          ctx.page.getSourceUrl(),
        );
        if (currentUrlVideoId != null && currentUrlVideoId !== activeVideoId) {
          return;
        }
      }

      const actualRate = player.getPlaybackRate?.();
      if (
        typeof actualRate !== "number" ||
        !Number.isFinite(actualRate) ||
        actualRate <= 0
      ) {
        return;
      }

      const steppedSpeed = normalizePlaybackSpeed(actualRate);
      player.setDefaultPlaybackRate?.(actualRate);
      if (steppedSpeed === ctx.getState().playbackSpeed) {
        return;
      }

      hasStoredSpeed = true;
      hasSyncedPageThisSession = true;
      lastSyncedPageRate = steppedSpeed;
      ctx.setState({ playbackSpeed: steppedSpeed });
      saveSetting(YOUTUBE_STORAGE_KEYS.playbackSpeed, steppedSpeed);
    },
  };
}
