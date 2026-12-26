import { runRpcRead } from "@/features/core/utils/rpc/run-rpc-read";
import { Effect } from "effect";
import { LogicWithRPC } from "@/features/core/utils/rpc/logic-with-rpc";
import type { FetchTranscriptInput } from "@app/common/features/youtube/types";
import {
  FetchTranscriptResult,
  YoutubeTranscriptBackgroundEvent,
  YoutubeTranscriptBackgroundRemoteInterface,
  YoutubeTranscriptBackgroundState,
} from "./types";
import type { BackgroundModuleDeps } from "@/features/core/live/background-worker/common";
import { youtubeSegmentsToText } from "@app/common/features/core/utils/social-media/youtube-segments-to-text";

export interface Deps extends BackgroundModuleDeps {}

type ExecutePagePlaybackRateScript = (injection: {
  target: { tabId: number };
  world: "MAIN";
  args: [rate: number];
  func: (rate: number) => void;
}) => Promise<unknown>;

/**
 * Runs inside YouTube's MAIN world via chrome.scripting.executeScript.
 * Must stay self-contained (no closures or module imports) so Chrome can
 * serialize and execute it in the page context.
 */
function applyYoutubePagePlaybackRate(rate: number): void {
  type YoutubePlayerElement = HTMLElement & {
    getPlaybackRate?: () => number;
    setPlaybackRate?: (suggestedRate: number) => void;
    getAvailablePlaybackRates?: () => number[];
  };

  const isShorts = window.location.pathname.startsWith("/shorts/");
  const player = (
    isShorts
      ? (document.getElementById("shorts-player") ??
        document.getElementById("movie_player"))
      : (document.getElementById("movie_player") ??
        document.getElementById("shorts-player"))
  ) as YoutubePlayerElement | null;

  const video =
    (player?.querySelector(
      "video.html5-main-video",
    ) as HTMLVideoElement | null) ??
    (player?.querySelector("video") as HTMLVideoElement | null) ??
    (document.querySelector(
      "video.html5-main-video",
    ) as HTMLVideoElement | null) ??
    (document.querySelector("video") as HTMLVideoElement | null);

  let playerRate = rate;
  if (player && typeof player.setPlaybackRate === "function") {
    const availableRates =
      typeof player.getAvailablePlaybackRates === "function"
        ? player.getAvailablePlaybackRates()
        : null;
    const validRates = Array.isArray(availableRates)
      ? availableRates.filter(
          (candidate): candidate is number =>
            typeof candidate === "number" &&
            Number.isFinite(candidate) &&
            candidate > 0,
        )
      : [];
    const minSupportedRate =
      validRates.length > 0 ? Math.min(...validRates) : 0.25;
    const maxSupportedRate =
      validRates.length > 0 ? Math.max(...validRates) : 2;

    playerRate = Math.min(maxSupportedRate, Math.max(minSupportedRate, rate));
    try {
      player.setPlaybackRate(playerRate);
    } catch {
      // Ignore player API errors and still update the video element below.
    }
  }

  try {
    const storageKey = "yt-player-playback-rate";
    const existingRaw = window.sessionStorage.getItem(storageKey);
    const existingParsed = existingRaw ? JSON.parse(existingRaw) : null;
    const nextPayload =
      existingParsed && typeof existingParsed === "object"
        ? {
            ...existingParsed,
            data: String(playerRate),
            creation: Date.now(),
          }
        : {
            data: String(playerRate),
            creation: Date.now(),
          };
    window.sessionStorage.setItem(storageKey, JSON.stringify(nextPayload));
  } catch {
    // Ignore storage errors in restricted contexts.
  }

  if (video) {
    video.defaultPlaybackRate = rate;
    video.playbackRate = rate;
  }
}

export class YoutubeTranscriptBackgroundLogic extends LogicWithRPC<
  Deps,
  YoutubeTranscriptBackgroundState,
  YoutubeTranscriptBackgroundEvent,
  YoutubeTranscriptBackgroundRemoteInterface
> {
  remoteInterface: YoutubeTranscriptBackgroundRemoteInterface = {
    fetchTranscript: this.fetchTranscript,
    generateTranscriptFromAudio: this.generateTranscriptFromAudio,
    setPagePlaybackRate: this.setPagePlaybackRate,
    events: this.events,
  };

  constructor(deps: Deps) {
    super({ deps, initialState: {} });
  }

  fetchTranscript(
    videoId: string,
    language: string,
  ): Promise<FetchTranscriptResult> {
    return this.withRpcReadSignal((signal) =>
      runRpcRead(this.fetchTranscriptEffect({ videoId, language }), signal),
    );
  }

  generateTranscriptFromAudio(
    videoId: string,
    language: string,
  ): Promise<FetchTranscriptResult> {
    // Rule W: paid audio transcription finishes and persists even when the caller closes.
    return Effect.runPromise(
      Effect.uninterruptible(
        this.fetchTranscriptEffect({ videoId, language, source: "audio" }),
      ),
    );
  }

  setPagePlaybackRate(rate: number): Promise<void> {
    return Effect.runPromise(this.setPagePlaybackRateEffect(rate));
  }

  private setPagePlaybackRateEffect(
    rate: number,
  ): Effect.Effect<void, unknown> {
    const tabId = this.rpcContext?.callingTabId;
    return Effect.gen({ self: this }, function* () {
      if (!Number.isFinite(rate) || rate <= 0 || tabId == null) {
        return;
      }

      const scripting = this.deps.webExtAPIs?.scripting;
      if (!scripting || typeof scripting.executeScript !== "function") {
        return;
      }

      yield* Effect.tryPromise({
        try: () =>
          (scripting.executeScript as unknown as ExecutePagePlaybackRateScript)(
            {
              target: { tabId },
              world: "MAIN",
              args: [rate],
              func: applyYoutubePagePlaybackRate,
            },
          ),
        catch: (error) => error,
      });
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          this.deps.services.errorHandling.captureError(error, {
            context: "youtube:set-page-playback-rate",
            errorClass: "yellow",
          });
        }),
      ),
    );
  }

  private fetchTranscriptEffect(
    input: FetchTranscriptInput,
  ): Effect.Effect<FetchTranscriptResult, unknown> {
    return Effect.gen({ self: this }, function* () {
      // The endpoint can save or charge. Only the caller's wait is interruptible.
      const result = yield* Effect.tryPromise({
        try: () =>
          this.deps.services.cloudFunctions.callFunction(
            "fetch-youtube-transcript",
            input,
            { captureError: true },
          ),
        catch: (error) => error,
      });

      return {
        entityId: result.entityId,
        entity: result.entity,
        transcript: result.transcript,
        transcriptStatus: result.transcriptStatus,
        transcriptText: youtubeSegmentsToText(result.transcript),
      };
    });
  }
}
