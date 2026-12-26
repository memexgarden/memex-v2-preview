import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { TaskState } from "@app/common/features/core/logic/logic";
import type { GlobalUIReader } from "@/features/global-ui-state/types";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import type {
  ContentEntity,
  SelectorEntity,
  YoutubeContentEntity,
} from "@app/common/features/page-interactions/types";
import { mapUserTimedSelectorContentIdDeterministic } from "@app/common/features/core/utils/content/content-id-policy";
import { extractYoutubeIdFromUrl } from "@app/common/features/social-media/utils/youtube-url";
import type { YoutubeIframeApiPlayer } from "../../types";

export interface VideoMiniPlayerLogicState {
  size: { width: number; height: number };
  position: { x: number; y: number };
  youtubeId: string;
  startTime?: number;
  player: YoutubeIframeApiPlayer | null;
  addTimestampState: TaskState;
  addTimestampError: string | null;
  loadPlayerState: TaskState;
  loadPlayerError: string | null;
}

export const MINI_PLAYER_HEADER_HEIGHT_PX = 36;

type VideoMiniPlayerLogicDependencies = Omit<
  ExtUIContextType,
  "globalLogic"
> & {
  globalReader: Pick<
    GlobalUIReader,
    | "state"
    | "getDefaultHighlightColor"
    | "hideFullScreenOverlay"
    | "addContentEntitiesToCache"
  >;
  youtubeId: string;
  startTime?: number;
};

export interface VideoMiniPlayerVideoMetadata {
  title?: string;
  channel?: string;
}

type VideoMiniPlayerDeps = Pick<
  VideoMiniPlayerLogicDependencies,
  "services" | "globalReader" | "bgModules" | "storage"
>;
type VideoMiniPlayerProps = Omit<
  VideoMiniPlayerLogicDependencies,
  keyof VideoMiniPlayerDeps | "globalState"
>;

export class VideoMiniPlayerLogic extends Logic<
  VideoMiniPlayerDeps & { initialInputs: VideoMiniPlayerProps },
  VideoMiniPlayerLogicState
> {
  readonly playerRef: { current: HTMLDivElement | null } = { current: null };
  private internalPlayer: YoutubeIframeApiPlayer | null = null;
  private hasInitializedPlayer = false;
  private isFirstLoad = true;
  private latestYoutubeId: string | null = null;
  private latestStartTime: number | undefined;

  constructor(
    deps: VideoMiniPlayerDeps & { initialInputs: VideoMiniPlayerProps },
  ) {
    const props = deps.initialInputs;

    const width = 400;
    const height = 225 + MINI_PLAYER_HEADER_HEIGHT_PX;
    super({
      deps,
      initialState: {
        size: { width, height },
        position: {
          x: window.innerWidth - (width + 40),
          y: window.innerHeight - (height + 100),
        },
        youtubeId: props.youtubeId,
        startTime: props.startTime,
        player: null,
        addTimestampState: "pristine",
        addTimestampError: null,
        loadPlayerState: "pristine",
        loadPlayerError: null,
      },
    });
  }

  protected onInputsChange(previous: VideoMiniPlayerProps): void {
    if (
      this.hasInitializedPlayer &&
      (previous.youtubeId !== this.currentInputs.youtubeId ||
        previous.startTime !== this.currentInputs.startTime)
    ) {
      this.applyVideoToPlayer();
    }
  }

  protected async onInitialize(): Promise<void> {
    this.signal.addEventListener(
      "abort",
      () => {
        this.internalPlayer?.destroy();
        this.internalPlayer = null;
      },
      { once: true },
    );

    if (!this.hasInitializedPlayer) {
      this.hasInitializedPlayer = true;
      this.latestYoutubeId = this.currentInputs.youtubeId;
      this.latestStartTime = this.currentInputs.startTime;
      void this.loadPlayer();
      return;
    }

    this.applyVideoToPlayer();
  }

  protected async onCleanup(): Promise<void> {
    this.internalPlayer?.destroy();
    this.internalPlayer = null;
    this.hasInitializedPlayer = false;
    this.isFirstLoad = true;
    this.latestYoutubeId = null;
    this.latestStartTime = undefined;
  }

  setSize = (width: number, height: number) => {
    this.setState({ size: { width, height } });
  };

  setPosition = (x: number, y: number) => {
    this.setState({ position: { x, y } });
  };

  closePlayer = () => {
    this.deps.globalReader.hideFullScreenOverlay();
  };

  addCurrentTimestampToLastActiveEditorForPlayer = (): Promise<void> =>
    this.executeTask("addTimestamp", () =>
      this.addCurrentTimestampEffect(this.signal),
    );

  openTranscriptForPlayer = () => {
    this.openTranscript(this.getPlayerMetadata());
  };

  openNotesForPlayer = () => {
    this.openNotes(this.getPlayerMetadata());
  };

  private addCurrentTimestampEffect(
    signal: AbortSignal,
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { currentTime, metadata } = yield* Effect.try({
        try: () => ({
          currentTime: this.state.player?.getCurrentTime?.(),
          metadata: this.getPlayerMetadata(),
        }),
        catch: (error) => error,
      });
      if (signal.aborted) return;
      if (currentTime == null || Number.isNaN(currentTime)) {
        this.currentInputs.events.emitDetached({
          type: "showError",
          errorCategory: "red",
          message: "Could not add the video timestamp. Try again.",
        });
        return;
      }

      const userId = this.deps.globalReader.state.user?.id;
      const selector = yield* this.createTimestampSelector({
        startTime: currentTime,
        metadata,
      });
      if (signal.aborted) return;
      if (this.deps.globalReader.state.user?.id !== userId) return;
      yield* Effect.try({
        try: () => this.deps.globalReader.addContentEntitiesToCache([selector]),
        catch: (error) => error,
      });
      if (signal.aborted) return;
      this.currentInputs.events.emitDetached({
        type: "editorCommandRequested",
        target: "editor",
        routing: "last-active-editor",
        operations: [
          {
            type: "insertReference",
            contentEntityId: selector.id,
            contentEntity: selector,
          },
          {
            type: "focus",
            mode: "focusWithoutHostScroll",
            force: true,
          },
        ],
      });
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          this.reportFailure(error, "video-mini-player:add-timestamp");
          if (signal.aborted) return;
          this.currentInputs.events.emitDetached({
            type: "showError",
            errorCategory: "red",
            message: "Could not add the video timestamp. Try again.",
          });
        }),
      ),
    );
  }

  private reportFailure(error: unknown, context: string): void {
    this.deps.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: { context, errorClass: "red" },
    });
  }

  openTranscript = (metadata?: VideoMiniPlayerVideoMetadata) => {
    this.currentInputs.events.emitDetached({
      type: "dashboardRouteRequested",
      route: "transcript",
      transcriptContent: {
        type: "youtube-transcript",
        videoId: this.currentInputs.youtubeId,
        sourceUrl: this.getVideoUrl(),
        title: metadata?.title,
      },
    });
  };

  openNotes = (metadata?: VideoMiniPlayerVideoMetadata) => {
    const videoEntity = this.cacheVideoLocally(metadata);

    this.currentInputs.events.emitDetached({
      type: "showNotes",
      contentEntityId: videoEntity.id,
    });
  };

  private createTimestampSelector({
    startTime,
    metadata,
  }: {
    startTime: number;
    metadata?: VideoMiniPlayerVideoMetadata;
  }): Effect.Effect<SelectorEntity & { unsaved: true }, unknown> {
    return Effect.gen({ self: this }, function* () {
      const youtubeId = this.currentInputs.youtubeId;
      const { videoEntity, userId, color } = yield* Effect.try({
        try: () => ({
          videoEntity: this.cacheVideoLocally(metadata),
          userId: this.deps.globalReader.state.user?.id,
          color: this.deps.globalReader.getDefaultHighlightColor() ?? 1,
        }),
        catch: (error) => error,
      });
      if (!userId) {
        return yield* Effect.fail(
          new Error(
            "User must be authenticated to create video timestamp selectors",
          ),
        );
      }

      const selectorId = yield* Effect.tryPromise({
        try: () =>
          mapUserTimedSelectorContentIdDeterministic({
            externalId: youtubeId,
            selectorType: "media_range",
            startTime,
          }),
        catch: (error) => error,
      });
      const now = Date.now();
      const selector: SelectorEntity & { unsaved: true } = {
        id: selectorId,
        type: "selector",
        selector_type: "media_range",
        target_id: videoEntity.id,
        external_id: youtubeId,
        start_time: startTime,
        color,
        text: "",
        created_at: now,
        updated_at: now,
        unsaved: true,
      };

      return selector;
    });
  }

  private cacheVideoLocally(
    metadata?: VideoMiniPlayerVideoMetadata,
  ): YoutubeContentEntity & { unsaved?: boolean } {
    const cachedEntity = this.findCachedYoutubeEntity();
    if (cachedEntity) {
      return cachedEntity;
    }

    const now = Date.now();
    const videoEntity: YoutubeContentEntity & { unsaved: true } = {
      id: this.currentInputs.youtubeId,
      type: "youtube",
      external_id: this.currentInputs.youtubeId,
      url: this.getVideoUrl(),
      title: metadata?.title ?? "",
      description: metadata?.channel ?? "",
      published_at: now,
      created_at: now,
      updated_at: now,
      unsaved: true,
    };

    this.deps.globalReader.addContentEntitiesToCache([videoEntity]);
    return videoEntity;
  }

  private findCachedYoutubeEntity():
    (YoutubeContentEntity & { unsaved?: boolean }) | undefined {
    return Object.values(this.deps.globalReader.state.contentEntities).find(
      (entity): entity is YoutubeContentEntity & { unsaved?: boolean } => {
        if (entity?.type !== "youtube") {
          return false;
        }

        const candidate = entity as ContentEntity & {
          external_id?: string;
          url?: string;
        };
        return (
          candidate.external_id === this.currentInputs.youtubeId ||
          candidate.id === this.currentInputs.youtubeId ||
          extractYoutubeIdFromUrl(candidate.url ?? "") ===
            this.currentInputs.youtubeId
        );
      },
    );
  }

  private getVideoUrl() {
    return `https://www.youtube.com/watch?v=${this.currentInputs.youtubeId}`;
  }

  private async loadPlayer(): Promise<void> {
    const signal = this.signal;
    const element = this.playerRef.current;
    if (signal.aborted || element == null) return;

    await this.executeTask("loadPlayer", () =>
      this.createPlayer(element, signal).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => {
            if (signal.aborted) return;
            this.reportFailure(error, "video-mini-player:load-player");
            this.currentInputs.events.emitDetached({
              type: "showError",
              errorCategory: "red",
              message: "Could not load the YouTube player.",
            });
          }),
        ),
      ),
    );
  }

  private createPlayer(
    element: HTMLDivElement,
    signal: AbortSignal,
  ): Effect.Effect<void, unknown> {
    const { youtubeId, startTime } = this.currentInputs;
    return Effect.tryPromise({
      try: async () => {
        const player =
          await this.deps.services.video.createYoutubeIframeApiPlayer({
            element,
            signal,
            options: {
              height: "100%",
              width: "100%",
              videoId: youtubeId,
              playerVars: {
                autoplay: 1,
                start: Math.floor(startTime ?? 0),
              },
              events: {
                onReady: ({ target }) => {
                  if (!signal.aborted) {
                    this.handlePlayerReady(target, youtubeId);
                  }
                },
              },
            },
          });
        // A closed Logic no longer owns a late player.
        if (signal.aborted) player.destroy();
        else this.internalPlayer = player;
      },
      catch: (error) => error,
    });
  }

  private handlePlayerReady(
    player: YoutubeIframeApiPlayer,
    initialYoutubeId: string,
  ): void {
    this.setState({ player });
    this.isFirstLoad = false;
    const { youtubeId, startTime } = this.currentInputs;
    if (youtubeId !== initialYoutubeId) {
      player.loadVideoById({
        videoId: youtubeId,
        startSeconds: Math.floor(startTime ?? 0),
      });
      return;
    }
    this.seekToStartTime(player);
  }

  private applyVideoToPlayer(): void {
    const previousYoutubeId = this.latestYoutubeId;
    const previousStartTime = this.latestStartTime;
    const { player } = this.state;
    this.latestYoutubeId = this.currentInputs.youtubeId;
    this.latestStartTime = this.currentInputs.startTime;

    if (player == null) {
      return;
    }

    if (previousYoutubeId !== this.currentInputs.youtubeId) {
      player.loadVideoById({
        videoId: this.currentInputs.youtubeId,
        startSeconds: this.currentInputs.startTime
          ? Math.floor(this.currentInputs.startTime)
          : 0,
      });
    }

    if (
      previousStartTime !== this.currentInputs.startTime &&
      !this.isFirstLoad
    ) {
      this.seekToStartTime(player);
    }
  }

  private seekToStartTime(player: YoutubeIframeApiPlayer): void {
    if (this.currentInputs.startTime === undefined || this.isFirstLoad) {
      return;
    }

    player.seekTo(this.currentInputs.startTime, true);
    player.playVideo();
  }

  private getPlayerMetadata(): VideoMiniPlayerVideoMetadata {
    const videoData = this.state.player?.getVideoData?.();
    return {
      title: videoData?.title,
      channel: videoData?.author,
    };
  }
}
