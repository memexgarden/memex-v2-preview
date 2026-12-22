import { applyTemporaryInlineStyles } from "./temporary-inline-styles";
import { Logic } from "@app/common/features/core/logic/logic";
import {
  getOnboardingYoutubeSummaryThreadId,
  isOnboardingYoutubeUrl,
  isOnboardingYoutubeVideoId,
} from "@app/common/features/onboarding/constants";
import { hasConnectedAIProvider } from "@/features/ai-runtime/ui/provider-connection-required";
import { getApiUrl } from "@/setup/api-url";
import {
  CHAPTER_SUMMARIZE_CONTAINER_ID,
  DEFAULT_PLAYBACK_SPEED,
  MOBILE_SPEED_CONTROL_CONTAINER_ID,
  PLAYER_BUTTON_CONTAINER_ID,
  PLAYER_BUTTON_WRAPPER_ID,
  REACT_ROOTS,
  STORAGE_KEYS,
  YOUTUBE_RUNTIME_VERSION_ATTRIBUTE,
  ADD_NOTE_BEFORE_PLAYBACK_TOOLTIP,
} from "./constants";
import type {
  ContentEntity,
  MediaRangeSelectorEntity,
  SelectorEntity,
  YoutubeContentEntity,
  YoutubeVideoLikeContentEntity,
} from "@app/common/features/page-interactions/types";
import { formatSecondsToHHMMSS } from "@app/common/utils/format-time";
import { clusterTranscript } from "@app/common/features/youtube/utils/cluster-transcript";
import { sleep } from "@/utils/sleep";
import { debounce } from "@/utils/debounce";
import type { VideoPlayer } from "@/features/video/types";
import { extractYoutubeIdFromUrl } from "@app/common/utils/url-utils/youtube-url";
import {
  getMobileYoutubePlayerContainer,
  isYoutubeVideoEntityType,
  normalizePlaybackSpeed,
} from "../../utils/youtube-injection-surface";
import {
  mapSharedContentIdDeterministicSync,
  mapUserTimedSelectorContentIdDeterministic,
} from "@app/common/features/page-interactions/id-policy";
import {
  getCurrentViewerYoutubeInjectionIntegration,
  subscribeToViewerYoutubeInjectionIntegration,
} from "@/features/content-viewer";
import {
  startMobileYoutubeChromeCleanup,
  type MobileYoutubeChromeCleanupHandle,
} from "./mobile-youtube-cleanup";
import { createYouTubeInjectionInitialState } from "./youtube-injection-initial-state";
import {
  createYoutubeInjectionPage,
  getYoutubeEntityVideoId,
} from "./youtube-injection-page";
import type {
  DisplayTranscriptSegment,
  YouTubeInjectionCore,
  YouTubeInjectionLogicDeps,
  YouTubeInjectionLogicProps,
  YouTubeInjectionLogicState,
} from "./youtube-injection-types";

type SummarizeVideoOptions = {
  adjustPrompt?: boolean;
};

export class YouTubeInjectionLogic extends Logic<
  YouTubeInjectionLogicDeps & { initialInputs: YouTubeInjectionLogicProps },
  YouTubeInjectionLogicState
> {
  readonly viewIdentity = Symbol();

  private readonly core: YouTubeInjectionCore = {
    deps: this.deps,
    getState: () => this.state,
    setState: (updates) => this.setState(updates),
    getSignal: () => this.signal,
    getInputs: () => this.currentInputs,
    executeTask: (name, task) => this.executeTask(name, task),
  };
  private readonly page = createYoutubeInjectionPage(this.core);

  private connected = false;
  private disconnectEvents: (() => void) | null = null;

  connectInjection = (): (() => void) => {
    this.connected = true;
    void this.refreshVideoSession();
    return this.disconnectInjection;
  };

  private videoPlayer: VideoPlayer | null = null;
  private activeVideoSessionId: string | null = null;
  private hasStoredPlaybackSpeed = false;
  private hasSyncedPagePlaybackRateThisSession = false;
  private lastSyncedPagePlaybackRate: number | null = null;
  private pagePlaybackRateSyncInFlight = false;
  private pendingPagePlaybackRateSync: number | null = null;
  private initGeneration = 0;
  private observer: MutationObserver | null = null;
  private listenersSet = false;
  private lastSeekTime: number | null = null;
  private lastSeekTimestamp: number = 0;
  private pendingJumpTime: number | null = null;
  private internallyRemovedMainMountPoints = new Map<HTMLElement, number>();
  private pendingMobileMountPublishFrames: number[] = [];
  private pendingMobileYoutubeCleanup: MobileYoutubeChromeCleanupHandle | null =
    null;
  private pendingMobileMainMountGeneration: number | null = null;
  private mobileYoutubeChromeCleanupGeneration: number | null = null;
  private mobileAppStyles: ReturnType<
    typeof applyTemporaryInlineStyles
  > | null = null;
  private mobileBodyStyles: ReturnType<
    typeof applyTemporaryInlineStyles
  > | null = null;

  private stopIfRuntimeContextInvalidated() {
    if (
      this.currentInputs.viewerSourceUrl != null ||
      this.page.getViewerIntegration() != null
    ) {
      return false;
    }

    if (!this.deps.services.webExtension.isRuntimeContextInvalidated()) {
      return false;
    }

    this.observer?.disconnect();
    this.observer = null;
    this.restoreMobileAppStyles();
    this.restoreMobileBodyStyles();
    return true;
  }

  private cancelPendingMobileMountPublish() {
    for (const frame of this.pendingMobileMountPublishFrames) {
      window.cancelAnimationFrame(frame);
    }
    this.pendingMobileMountPublishFrames = [];
  }

  private cancelPendingMobileYoutubeCleanup() {
    this.pendingMobileYoutubeCleanup?.cancel();
    this.pendingMobileYoutubeCleanup = null;
  }

  private runMobileYoutubeChromeCleanup(generation: number) {
    this.cancelPendingMobileYoutubeCleanup();

    const cleanup = startMobileYoutubeChromeCleanup({
      document: this.page.getDocument(),
      window,
      isCurrent: () => this.isCurrentGeneration(generation),
    });
    this.pendingMobileYoutubeCleanup = cleanup;

    return cleanup.ready.finally(() => {
      if (this.pendingMobileYoutubeCleanup === cleanup) {
        this.pendingMobileYoutubeCleanup = null;
      }
    });
  }

  private scheduleMobileMountPointPublish(params: {
    container: HTMLElement;
    speedControlAnchor: HTMLElement;
    generation: number;
  }) {
    this.cancelPendingMobileMountPublish();
    const firstFrame = window.requestAnimationFrame(() => {
      const secondFrame = window.requestAnimationFrame(() => {
        this.pendingMobileMountPublishFrames = [];

        if (
          !this.isCurrentGeneration(params.generation) ||
          !params.container.isConnected ||
          !params.speedControlAnchor.isConnected
        ) {
          return;
        }

        if (
          this.state.mountPoint !== params.container ||
          this.state.mobileSpeedControlAnchor !== params.speedControlAnchor ||
          !this.state.hasVideoPlayer
        ) {
          this.setState({
            mountPoint: params.container,
            mobileSpeedControlAnchor: params.speedControlAnchor,
            hasVideoPlayer: true,
          });
        }
      });

      this.pendingMobileMountPublishFrames = [secondFrame];
    });

    this.pendingMobileMountPublishFrames = [firstFrame];
  }

  private markMainMountPoint(container: HTMLElement) {
    container.setAttribute(
      YOUTUBE_RUNTIME_VERSION_ATTRIBUTE,
      this.page.getRuntimeVersion(),
    );
  }

  private getMainMountPointCandidates(): HTMLElement[] {
    return Array.from(
      this.page
        .getDocument()
        .querySelectorAll<HTMLElement>(`#${REACT_ROOTS.youtubeInterface}`),
    );
  }

  private getMobileSpeedControlAnchorCandidates(): HTMLElement[] {
    return Array.from(
      this.page
        .getDocument()
        .querySelectorAll<HTMLElement>(`#${MOBILE_SPEED_CONTROL_CONTAINER_ID}`),
    );
  }

  private getExistingMainMountPoint() {
    const candidates = this.getMainMountPointCandidates();

    if (
      this.state.mountPoint instanceof HTMLElement &&
      this.state.mountPoint.isConnected &&
      candidates.includes(this.state.mountPoint)
    ) {
      return this.state.mountPoint;
    }

    const currentRuntimeVersion = this.page.getRuntimeVersion();
    const matchingRuntimeCandidate = candidates.find(
      (candidate) =>
        candidate.getAttribute(YOUTUBE_RUNTIME_VERSION_ATTRIBUTE) ===
        currentRuntimeVersion,
    );
    if (matchingRuntimeCandidate) {
      return matchingRuntimeCandidate;
    }

    return candidates[0] ?? null;
  }

  private removeDuplicateMainMountPoints(containerToKeep: HTMLElement) {
    for (const candidate of this.getMainMountPointCandidates()) {
      if (candidate !== containerToKeep) {
        this.markInternalMainMountPointRemoval(candidate);
        candidate.remove();
      }
    }
  }

  private removeDuplicateMobileSpeedControlAnchors(anchorToKeep: HTMLElement) {
    for (const candidate of this.getMobileSpeedControlAnchorCandidates()) {
      if (candidate !== anchorToKeep) {
        candidate.remove();
      }
    }
  }

  private markInternalMainMountPointRemoval(container: HTMLElement) {
    this.internallyRemovedMainMountPoints.set(
      container,
      (this.internallyRemovedMainMountPoints.get(container) ?? 0) + 1,
    );
  }

  private consumeInternalMainMountPointRemoval(container: HTMLElement) {
    const removalCount =
      this.internallyRemovedMainMountPoints.get(container) ?? 0;
    if (removalCount <= 0) {
      return false;
    }

    if (removalCount === 1) {
      this.internallyRemovedMainMountPoints.delete(container);
    } else {
      this.internallyRemovedMainMountPoints.set(container, removalCount - 1);
    }
    return true;
  }

  private getReusableMainMountPoint(existingContainer: HTMLElement | null) {
    if (!existingContainer) {
      return null;
    }

    if (
      this.state.mountPoint === existingContainer ||
      existingContainer.getAttribute(YOUTUBE_RUNTIME_VERSION_ATTRIBUTE) ===
        this.page.getRuntimeVersion()
    ) {
      if (this.state.mountPoint !== existingContainer) {
        existingContainer.replaceChildren();
      }
      this.removeDuplicateMainMountPoints(existingContainer);
      return existingContainer;
    }

    return null;
  }

  constructor(
    deps: YouTubeInjectionLogicDeps & {
      initialInputs: YouTubeInjectionLogicProps;
    },
  ) {
    const props = deps.initialInputs;

    super({
      deps,
      initialState: createYouTubeInjectionInitialState(deps, props),
    });
  }

  async refreshVideoSession() {
    if (!this.connected) return;
    const generation = ++this.initGeneration;
    if (this.stopIfRuntimeContextInvalidated()) {
      return;
    }

    if (this.page.isMobile()) {
      this.cancelPendingMobileMountPublish();
      this.cancelPendingMobileYoutubeCleanup();
      this.pendingMobileMainMountGeneration = null;
      this.mobileYoutubeChromeCleanupGeneration = null;
    }
    this.resetVideoSession();
    this.setState(
      createYouTubeInjectionInitialState(this.deps, this.currentInputs),
    );

    if (!this.listenersSet) {
      this.disconnectEvents = this.currentInputs.events.listen((event) => {
        if (event.type === "page_urlChanged") {
          void this.refreshVideoSession();
        }
        if (event.type === "unloadContentScript") {
          this.removeInjectedUI();
        }
        if (event.type === "entityCreated" || event.type === "entityUpdated") {
          this.applyCurrentVideoSaveFeedback(event.entity);
        }
        if (event.type === "__deprecated_currentContentEntityUpdated") {
          if (this.isCurrentYoutubeContent()) {
            void this.refreshVideoSession();
          } else {
            this.removeInjectedUI();
          }
        }
        if (event.type === "youtubeTimestampReferenceRequested") {
          if (this.shouldBlockEmbedNoteUntilPlayback()) {
            this.currentInputs.events.emitDetached({
              type: "showError",
              errorCategory: "yellow",
              message: ADD_NOTE_BEFORE_PLAYBACK_TOOLTIP,
            });
            return;
          }

          void this.addNoteFromRange({
            useCurrentTime: true,
            selectorReferenceRouting: event.routing,
          }).catch((error) => {
            // oxlint-disable-next-line architecture/logic-signal -- Rule W: the user asked for this timestamp note, so its failure must reach the user also after cleanup.
            this.currentInputs.events.emitDetached({
              type: "showError",
              errorCategory: "red",
              message:
                "Failed to add video timestamp: " + (error as Error).message,
            });
          });
        }
      });
      this.listenersSet = true;
    }

    if (!this.isCurrentYoutubeContent()) {
      this.removeInjectedUI();
      return;
    }

    const signal = this.signal;
    try {
      const storedInterfaceVisible = this.page.isMobile()
        ? true
        : await this.deps.bgModules.settings.getLocalSetting(
            STORAGE_KEYS.isInterfaceVisible,
          );
      if (signal.aborted || !this.isCurrentGeneration(generation)) {
        return;
      }

      const storedPlaybackSpeed =
        await this.deps.bgModules.settings.getLocalSetting(
          STORAGE_KEYS.playbackSpeed,
        );
      if (
        !this.isCurrentGeneration(generation) ||
        this.stopIfRuntimeContextInvalidated()
      ) {
        return;
      }
      const hasStoredPlaybackSpeed =
        typeof storedPlaybackSpeed === "number" &&
        Number.isFinite(storedPlaybackSpeed);

      this.hasStoredPlaybackSpeed = hasStoredPlaybackSpeed;
      this.setState({
        isInterfaceVisible:
          typeof storedInterfaceVisible === "boolean"
            ? storedInterfaceVisible
            : true,
        playbackSpeed: hasStoredPlaybackSpeed
          ? normalizePlaybackSpeed(storedPlaybackSpeed)
          : DEFAULT_PLAYBACK_SPEED,
      });
    } catch (error) {
      // oxlint-disable-next-line architecture/logic-signal -- Rule W: a failed settings read must reach the error log also when cleanup came during the read.
      this.deps.bgModules.errorHandling.events.emitDetached({
        type: "captureError",
        error,
        options: {
          context: "youtube-load-player-settings",
          errorClass: "red",
        },
      });
      if (!signal.aborted && this.isCurrentGeneration(generation)) {
        this.currentInputs.events.emitDetached({
          type: "showError",
          errorCategory: "red",
          message: "Could not load the Memex YouTube player settings.",
        });
      }
      return;
    }

    this.setupObserver();
    this.checkMountPoints();

    void this.findVideoPlayerWithRetry(generation);
  }

  private resetVideoSession() {
    this.videoPlayer?.removeListeners();
    this.videoPlayer = null;
    this.activeVideoSessionId = null;
    this.hasStoredPlaybackSpeed = false;
    this.hasSyncedPagePlaybackRateThisSession = false;
    this.lastSyncedPagePlaybackRate = null;
    this.pagePlaybackRateSyncInFlight = false;
    this.pendingPagePlaybackRateSync = null;
    this.lastSeekTime = null;
    this.lastSeekTimestamp = 0;
    this.pendingJumpTime = null;
  }

  private isCurrentGeneration(generation: number) {
    return (
      !this.signal.aborted &&
      this.connected &&
      generation === this.initGeneration
    );
  }

  private isResolvedDuration(duration: number | undefined): duration is number {
    return duration != null && Number.isFinite(duration) && duration > 0;
  }

  private syncVideoDuration(generation: number): boolean {
    if (!this.isCurrentGeneration(generation) || !this.videoPlayer) {
      return false;
    }

    const duration = this.videoPlayer.getDuration();
    if (!this.isResolvedDuration(duration)) {
      return false;
    }

    if (this.state.videoDuration !== duration) {
      this.setState({ videoDuration: duration });
    }

    return true;
  }

  private async findVideoPlayerWithRetry(generation: number) {
    if (!this.isCurrentYoutubeContent()) {
      return;
    }

    for (let i = 0; i < 20; i++) {
      if (!this.isCurrentGeneration(generation)) {
        return;
      }

      await this.findVideoPlayer(generation);
      if (
        !this.isCurrentGeneration(generation) ||
        (this.videoPlayer != null && this.syncVideoDuration(generation))
      ) {
        break;
      }
      await sleep(400);
    }
  }

  disconnectInjection = (): void => {
    if (!this.connected) return;
    this.connected = false;
    this.disconnectEvents?.();
    this.disconnectEvents = null;
    this.listenersSet = false;
    this.removeInjectedUI();
  };

  protected async onInitialize(): Promise<void> {
    const syncViewerIntegration = () => {
      const viewerIntegration = getCurrentViewerYoutubeInjectionIntegration();
      this.setState({ viewerIntegration });
    };
    this.registerCleanup(
      subscribeToViewerYoutubeInjectionIntegration(syncViewerIntegration),
    );
    syncViewerIntegration();
    this.connectInjection();
  }

  protected onInputsChange(previous: YouTubeInjectionLogicProps): void {
    const current = this.currentInputs;
    const sourceChanged = previous.viewerSourceUrl !== current.viewerSourceUrl;
    if (sourceChanged)
      this.setState({ isYoutubePage: this.page.isYoutubePage() });
    if (
      sourceChanged ||
      previous.viewerActionBarMountPoint !== current.viewerActionBarMountPoint
    ) {
      this.syncMountPoints();
    }
  }

  protected async onCleanup(): Promise<void> {
    this.disconnectInjection();
  }

  private hasCurrentVideoStarted() {
    const currentTime = this.videoPlayer?.getCurrentTime();
    return currentTime != null && currentTime > 0;
  }

  private hasEmbedVideoStarted() {
    return this.state.hasVideoStarted || this.hasCurrentVideoStarted();
  }

  private syncVideoStartedState() {
    if (!this.hasCurrentVideoStarted() || this.state.hasVideoStarted) {
      return;
    }

    this.setState({ hasVideoStarted: true });
  }

  private shouldBlockEmbedNoteUntilPlayback() {
    return this.page.isEmbedSurface() && !this.hasEmbedVideoStarted();
  }

  private isMobileYoutubePlayerLoaded() {
    if (!this.page.isMobile() || !this.page.isYoutubePage()) {
      return true;
    }

    if (
      this.page.getViewerIntegration() != null &&
      this.isCurrentYoutubeContent()
    ) {
      return true;
    }

    return (
      this.videoPlayer != null ||
      getMobileYoutubePlayerContainer(this.page.getDocument()) != null
    );
  }

  private hideMobileYoutubeAppWhileWaitingForPlayer() {
    if (!this.page.isMobile() || !this.page.isYoutubePage()) {
      return;
    }

    const youtubeApp = this.page.getDocument().querySelector("#app");
    if (this.mobileAppStyles?.element === youtubeApp) {
      return;
    }
    this.restoreMobileAppStyles();
    if (youtubeApp instanceof HTMLElement) {
      this.mobileAppStyles = applyTemporaryInlineStyles(youtubeApp, [
        ["opacity", "0"],
        ["pointer-events", "none"],
      ]);
    }
  }

  private restoreMobileAppStyles() {
    this.mobileAppStyles?.restore();
    this.mobileAppStyles = null;
  }

  private applyCurrentVideoSaveFeedback(entity: ContentEntity) {
    const updatedVideoId = getYoutubeEntityVideoId(entity);
    if (!updatedVideoId) {
      return;
    }

    const currentEntity = this.page.getCurrentContentEntity();
    const currentVideoId = currentEntity
      ? getYoutubeEntityVideoId(currentEntity)
      : this.getVideoMetadata()?.videoId;
    if (updatedVideoId !== currentVideoId) {
      return;
    }

    const hasLocalSaveFeedback = entity.unsaved !== true;
    if (this.state.hasLocalSaveFeedback !== hasLocalSaveFeedback) {
      this.setState({ hasLocalSaveFeedback });
    }
  }

  private isCurrentYoutubeContent() {
    return (
      isYoutubeVideoEntityType(this.page.getCurrentContentEntity()?.type) ||
      this.videoPlayer != null ||
      this.page.isYoutubePage() ||
      this.page.isTutorialPage() ||
      this.page.isLandingDemoPage() ||
      this.page.isViewerEmbedPage() ||
      this.page.getViewerIntegration() != null
    );
  }

  getVideoMetadata():
    | {
        videoId: string;
        videoUrl: string;
        videoTitle: string;
        videoChannel: string;
      }
    | undefined {
    if (this.videoPlayer) {
      const videoUrl = this.videoPlayer.getVideoUrl();
      if (videoUrl) {
        const videoId = extractYoutubeIdFromUrl(videoUrl);
        if (videoId) {
          return {
            videoId,
            videoUrl,
            videoTitle: this.videoPlayer.getMetadata().title ?? "",
            videoChannel: this.videoPlayer.getMetadata().channel ?? "",
          };
        }
      }
    } else if (this.page.isYoutubePage()) {
      const videoId = extractYoutubeIdFromUrl(this.page.getSourceUrl());
      if (videoId) {
        return {
          videoId,
          videoUrl: this.page.getSourceUrl(),
          videoTitle:
            (
              this.deps.globalLogic.state.contentEntities[
                videoId
              ] as YoutubeContentEntity
            )?.title ?? "",
          videoChannel: "",
        };
      }
    } else {
      const currentEntity = this.page.getCurrentContentEntity();
      if (!currentEntity || !isYoutubeVideoEntityType(currentEntity.type)) {
        return;
      }
      const entity = currentEntity as YoutubeVideoLikeContentEntity;
      const videoId = getYoutubeEntityVideoId(entity);
      if (videoId) {
        return {
          videoId,
          videoUrl: `https://www.youtube.com/watch?v=${videoId}`,
          videoTitle: entity.title ?? "",
          videoChannel: entity.description ?? "",
        };
      }
    }
    return undefined;
  }

  private setupObserver() {
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }

    if (!this.isCurrentYoutubeContent()) {
      return;
    }

    const generation = this.initGeneration;
    const debouncedCheck = debounce(() => {
      if (this.observer !== observer || !this.isCurrentGeneration(generation)) {
        return;
      }
      this.checkMountPoints();
      if (!this.isVideoPlayerConnected()) {
        void this.findVideoPlayer(generation);
      }
    }, 200);

    const observer = new MutationObserver((mutations) => {
      let shouldCheck = false;
      for (const mutation of mutations) {
        if (
          mutation.target instanceof HTMLElement &&
          (mutation.target.closest("#" + REACT_ROOTS.youtubeInterface) ||
            mutation.target.closest("#" + MOBILE_SPEED_CONTROL_CONTAINER_ID))
        ) {
          continue;
        }

        if (mutation.type === "childList") {
          const didRemoveMainMountPoint = Array.from(
            mutation.removedNodes,
          ).some((node) => {
            if (
              !(node instanceof HTMLElement) ||
              node.id !== REACT_ROOTS.youtubeInterface
            ) {
              return false;
            }

            return !this.consumeInternalMainMountPointRemoval(node);
          });
          if (didRemoveMainMountPoint) {
            shouldCheck = true;
            break;
          }

          const didRemoveMobileSpeedControlAnchor = Array.from(
            mutation.removedNodes,
          ).some(
            (node) =>
              node instanceof HTMLElement &&
              node.id === MOBILE_SPEED_CONTROL_CONTAINER_ID,
          );
          if (didRemoveMobileSpeedControlAnchor) {
            shouldCheck = true;
            break;
          }

          const isOurRemoval = Array.from(mutation.removedNodes).every(
            (node) => {
              if (!(node instanceof HTMLElement)) {
                return true;
              }
              return (
                node.id === REACT_ROOTS.youtubeInterface ||
                node.id === MOBILE_SPEED_CONTROL_CONTAINER_ID ||
                node.id === PLAYER_BUTTON_CONTAINER_ID ||
                node.id === PLAYER_BUTTON_WRAPPER_ID ||
                node.id === CHAPTER_SUMMARIZE_CONTAINER_ID ||
                node.closest?.("#" + REACT_ROOTS.youtubeInterface) ||
                node.closest?.("#" + MOBILE_SPEED_CONTROL_CONTAINER_ID)
              );
            },
          );

          if (mutation.removedNodes.length > 0 && !isOurRemoval) {
            shouldCheck = true;
            break;
          }
          if (mutation.addedNodes.length > 0) {
            const isOurAddition = Array.from(mutation.addedNodes).every(
              (node) => {
                if (!(node instanceof HTMLElement)) {
                  return true;
                }
                return (
                  node.id === REACT_ROOTS.youtubeInterface ||
                  node.id === MOBILE_SPEED_CONTROL_CONTAINER_ID ||
                  node.id === PLAYER_BUTTON_CONTAINER_ID ||
                  node.id === PLAYER_BUTTON_WRAPPER_ID ||
                  node.id === CHAPTER_SUMMARIZE_CONTAINER_ID ||
                  node.closest?.("#" + REACT_ROOTS.youtubeInterface) ||
                  node.closest?.("#" + MOBILE_SPEED_CONTROL_CONTAINER_ID)
                );
              },
            );
            if (!isOurAddition) {
              shouldCheck = true;
              break;
            }
          }
        }
      }

      if (shouldCheck) {
        debouncedCheck();
      }
    });
    this.observer = observer;
    observer.observe(this.page.getDocument().body, {
      childList: true,
      subtree: true,
    });
  }

  private isVideoPlayerConnected(): boolean {
    return (
      this.videoPlayer != null && this.videoPlayer.isConnected?.() !== false
    );
  }

  private async findVideoPlayer(generation: number) {
    if (!this.isCurrentYoutubeContent()) {
      return;
    }

    const player = await this.deps.services.video.findFirstVideoPlayer();
    if (!this.isCurrentGeneration(generation) || !player) {
      return;
    }

    const videoUrl = player.getVideoUrl();
    const videoId =
      (videoUrl ? extractYoutubeIdFromUrl(videoUrl) : undefined) ??
      (this.page.isYoutubePage()
        ? extractYoutubeIdFromUrl(this.page.getSourceUrl())
        : undefined);
    if (!videoId) {
      return;
    }

    if (player !== this.videoPlayer) {
      this.videoPlayer?.removeListeners();
      this.videoPlayer = player;
      this.activeVideoSessionId = videoId;
      if (!this.hasStoredPlaybackSpeed) {
        const currentRate = this.videoPlayer.getPlaybackRate?.();
        if (
          typeof currentRate === "number" &&
          Number.isFinite(currentRate) &&
          currentRate > 0
        ) {
          const normalizedRate = normalizePlaybackSpeed(currentRate);
          if (normalizedRate !== this.state.playbackSpeed) {
            this.setState({ playbackSpeed: normalizedRate });
          }
        }
      } else {
        this.applyPlaybackSpeedToPlayer();
      }
      this.videoPlayer.onLoadedMetadata(() => this.onVideoLoaded(generation));
      this.videoPlayer.onDurationChange(() =>
        this.onVideoDurationChange(generation),
      );
      this.videoPlayer.onTimeUpdate(() => this.onTimeUpdate(generation));
      this.videoPlayer.onRateChange?.(() => this.onVideoRateChange(generation));
    } else {
      this.activeVideoSessionId = videoId;
    }

    if (this.pendingJumpTime != null) {
      const pendingJumpTime = this.pendingJumpTime;
      this.pendingJumpTime = null;
      this.jumpToTime(pendingJumpTime);
    }

    if (!this.state.hasVideoPlayer) {
      this.setState({ hasVideoPlayer: true });
    }

    this.onVideoLoaded(generation);
  }

  private onVideoLoaded = (generation: number) => {
    if (!this.isCurrentGeneration(generation) || !this.videoPlayer) {
      return;
    }

    this.syncVideoDuration(generation);
    if (this.hasStoredPlaybackSpeed) {
      this.applyPlaybackSpeedToPlayer();
    }
    this.syncVideoStartedState();
    this.checkMountPoints();
  };

  private onVideoRateChange = (generation: number) => {
    if (
      !this.isCurrentGeneration(generation) ||
      !this.videoPlayer ||
      this.pagePlaybackRateSyncInFlight ||
      this.page.isAdShowing()
    ) {
      return;
    }

    if (this.page.isYoutubePage() && this.activeVideoSessionId != null) {
      const currentUrlVideoId = extractYoutubeIdFromUrl(
        this.page.getSourceUrl(),
      );
      if (
        currentUrlVideoId != null &&
        currentUrlVideoId !== this.activeVideoSessionId
      ) {
        return;
      }
    }

    const actualRate = this.videoPlayer.getPlaybackRate?.();
    if (
      typeof actualRate !== "number" ||
      !Number.isFinite(actualRate) ||
      actualRate <= 0
    ) {
      return;
    }

    const steppedSpeed = normalizePlaybackSpeed(actualRate);
    this.videoPlayer.setDefaultPlaybackRate?.(actualRate);
    if (steppedSpeed === this.state.playbackSpeed) {
      return;
    }

    this.hasStoredPlaybackSpeed = true;
    this.hasSyncedPagePlaybackRateThisSession = true;
    this.lastSyncedPagePlaybackRate = steppedSpeed;
    this.setState({ playbackSpeed: steppedSpeed });
    void this.deps.bgModules.settings.setLocalSetting(
      STORAGE_KEYS.playbackSpeed,
      steppedSpeed,
    );
  };

  private onVideoDurationChange = (generation: number) => {
    if (this.syncVideoDuration(generation)) {
      this.checkMountPoints();
    }
  };

  private onTimeUpdate = (generation: number) => {
    if (!this.isCurrentGeneration(generation) || !this.videoPlayer) {
      return;
    }

    const currentTime = this.videoPlayer.getCurrentTime();
    if (currentTime == null) return;

    this.syncVideoStartedState();

    if (this.lastSeekTime !== null) {
      const timeSinceSeek = Date.now() - this.lastSeekTimestamp;
      const isCloseToSeek = Math.abs(currentTime - this.lastSeekTime) < 2;

      if (timeSinceSeek < 2000 && !isCloseToSeek) {
        return;
      }
      this.lastSeekTime = null;
    }

    if (Math.abs(this.state.videoTime - currentTime) >= 0.5) {
      this.setState({ videoTime: currentTime });
    }
  };

  private checkMountPoints() {
    if (this.stopIfRuntimeContextInvalidated()) {
      return;
    }

    if (!this.isCurrentYoutubeContent()) {
      this.removeInjectedUI();
      return;
    }

    if (!this.isMobileYoutubePlayerLoaded()) {
      this.hideMobileYoutubeAppWhileWaitingForPlayer();
      return;
    }
    this.restoreMobileAppStyles();

    if (
      !this.videoPlayer &&
      !this.page.isYoutubePage() &&
      !this.page.isTutorialPage() &&
      !this.page.isLandingDemoPage() &&
      !this.page.isViewerEmbedPage()
    ) {
      return;
    }
    this.checkMainMountPoint();
    if (this.page.isMobile()) {
      this.removePlayerButtonMountPoint();
    } else {
      this.removeMobileSpeedControlAnchor();
      this.checkPlayerButtonMountPoint();
    }
  }

  syncMountPoints = () => {
    this.checkMountPoints();
  };

  private checkMainMountPoint() {
    const explicitViewerMountPoint = this.page.getViewerActionBarMountPoint();
    if (explicitViewerMountPoint || !this.page.isMobile()) {
      this.restoreMobileBodyStyles();
    }
    if (explicitViewerMountPoint) {
      explicitViewerMountPoint.style.width = "100%";
      if (this.state.mountPoint !== explicitViewerMountPoint) {
        this.setState({ mountPoint: explicitViewerMountPoint });
      }
      return;
    }

    const existingContainer = this.getExistingMainMountPoint();

    if (this.page.isMobile()) {
      if (!this.isMobileYoutubePlayerLoaded()) {
        this.hideMobileYoutubeAppWhileWaitingForPlayer();
        return;
      }
      void this.checkMobileMainMountPoint(
        existingContainer,
        this.initGeneration,
      );
      return;
    }

    let targetParent: Element | null = null;
    let insertMethod: "afterbegin" | "afterend" = "afterbegin";

    if (this.page.isViewerEmbedPage()) {
      const playerContainer = this.page
        .getDocument()
        .querySelector("#player-container-id");
      if (playerContainer) {
        targetParent = playerContainer;
        insertMethod = "afterend";
      }
    } else if (this.page.isLandingDemoPage()) {
      const iframe = this.page
        .getDocument()
        .querySelector('iframe[src*="youtube.com/embed"]');
      if (iframe && iframe.parentElement) {
        targetParent = iframe.parentElement;
        insertMethod = "afterend";
      }
    } else if (this.page.isTutorialPage()) {
      const iframe = this.page
        .getDocument()
        .querySelector('iframe[src*="youtube.com/embed"]');
      if (iframe && iframe.parentElement) {
        targetParent = iframe.parentElement;
        insertMethod = "afterbegin";
      }
    } else if (this.page.isYoutubePage()) {
      const playerAnchor = this.page.getDesktopPlayerMountAnchor();
      if (playerAnchor) {
        targetParent = playerAnchor;
        insertMethod = "afterend";
      }
    }

    if (!targetParent) {
      return;
    }

    let container = this.getReusableMainMountPoint(existingContainer);
    if (!container) {
      container = this.page.getDocument().createElement("div");
      container.id = REACT_ROOTS.youtubeInterface;
      if (existingContainer?.isConnected) {
        this.markInternalMainMountPointRemoval(existingContainer);
        existingContainer.replaceWith(container);
      }
    }
    this.markMainMountPoint(container);
    const isTutorial = this.page.isTutorialPage();
    container.style.width = "100%";
    if (isTutorial) {
      container.style.height = "100%";
      container.style.position = "absolute";
      container.style.inset = "0";
      container.style.zIndex = "1";
      if (targetParent instanceof HTMLElement) {
        targetParent.style.position = "relative";
      }
    } else {
      container.style.removeProperty("height");
      container.style.removeProperty("position");
      container.style.removeProperty("inset");
      container.style.removeProperty("z-index");
    }

    const isCorrectPosition =
      this.page.getDocument().contains(container) &&
      (insertMethod === "afterbegin"
        ? container.parentElement === targetParent
        : container.parentElement === targetParent.parentElement &&
          targetParent.nextElementSibling === container);

    if (!isCorrectPosition) {
      if (container.isConnected) {
        this.markInternalMainMountPointRemoval(container);
      }
      if (insertMethod === "afterbegin") {
        targetParent.insertAdjacentElement("afterbegin", container);
      } else {
        targetParent.insertAdjacentElement("afterend", container);
      }
    }
    this.removeDuplicateMainMountPoints(container);

    if (this.state.mountPoint !== container) {
      this.setState({ mountPoint: container as HTMLElement });
    }
  }

  private checkMobileMainMountPoint(
    existingContainer: HTMLElement | null,
    generation: number,
  ) {
    if (this.pendingMobileMainMountGeneration === generation) {
      return;
    }

    this.pendingMobileMainMountGeneration = generation;

    try {
      this.applyMobileYoutubeDocumentLayout();

      if (this.mobileYoutubeChromeCleanupGeneration !== generation) {
        this.mobileYoutubeChromeCleanupGeneration = generation;
        void this.runMobileYoutubeChromeCleanup(generation);
      }
      if (!this.isCurrentGeneration(generation)) {
        return;
      }

      this.mountMobileMainMountPoint(existingContainer, generation);
    } finally {
      if (this.pendingMobileMainMountGeneration === generation) {
        this.pendingMobileMainMountGeneration = null;
      }
    }
  }

  private applyMobileYoutubeDocumentLayout() {
    const body = this.page.getDocument().body;
    if (this.mobileBodyStyles?.element === body) {
      return;
    }
    this.restoreMobileBodyStyles();
    this.mobileBodyStyles = applyTemporaryInlineStyles(body, [
      ["cursor", "default"],
      ["display", "flex"],
      ["flex-direction", "column"],
      ["height", "100vh"],
      ["overflow-x", "hidden"],
      ["overflow-y", "hidden"],
      ["padding-top", "0", "important"],
      ["padding-right", "0", "important"],
      ["padding-bottom", "0", "important"],
      ["padding-left", "0", "important"],
      ["box-sizing", "border-box"],
    ]);
  }

  private restoreMobileBodyStyles() {
    this.mobileBodyStyles?.restore();
    this.mobileBodyStyles = null;
  }

  private mountMobileMainMountPoint(
    existingContainer: HTMLElement | null,
    generation: number,
  ) {
    const target = getMobileYoutubePlayerContainer(this.page.getDocument());
    let container = this.getReusableMainMountPoint(existingContainer);
    if (!container) {
      container = this.page.getDocument().createElement("div");
      container.id = REACT_ROOTS.youtubeInterface;
      if (existingContainer?.isConnected) {
        this.markInternalMainMountPointRemoval(existingContainer);
        existingContainer.replaceWith(container);
      }
    }
    this.markMainMountPoint(container);

    // Add, never assign: the theme's "dark" class sits on this element too.
    container.classList.add("watch-below-the-player", "youtube-injection");
    container.style.display = "flex";
    container.style.width = "100%";
    container.style.maxWidth = "100%";
    container.style.minWidth = "0";
    container.style.alignSelf = "stretch";
    container.style.removeProperty("overflow");
    container.style.removeProperty("overflow-x");
    container.style.removeProperty("overflow-y");
    container.style.removeProperty("overscroll-behavior");
    container.style.height = "calc(100% - 50px)";
    container.style.position = "relative";
    container.style.removeProperty("inset");
    container.style.top = "0";
    container.style.bottom = "-45px";
    container.style.minHeight = "10%";
    container.style.flex = "1";
    container.style.zIndex = "1";

    const isCorrectPosition =
      target instanceof HTMLElement
        ? target.nextElementSibling === container
        : container.parentElement === this.page.getDocument().body;

    if (
      target instanceof HTMLElement &&
      target !== container &&
      !isCorrectPosition
    ) {
      if (container.isConnected) {
        this.markInternalMainMountPointRemoval(container);
      }
      target.insertAdjacentElement("afterend", container);
    } else if (!isCorrectPosition) {
      if (container.isConnected) {
        this.markInternalMainMountPointRemoval(container);
      }
      this.page.getDocument().body.appendChild(container);
    }
    this.removeDuplicateMainMountPoints(container);
    const speedControlAnchor = this.checkMobileSpeedControlAnchor(target);
    this.scheduleMobileMountPointPublish({
      container,
      speedControlAnchor,
      generation,
    });
  }

  private checkMobileSpeedControlAnchor(target: HTMLElement | null) {
    const anchor = this.getOrCreateMobileSpeedControlAnchor();
    anchor.style.width = "100%";
    anchor.style.maxWidth = "100%";
    anchor.style.alignSelf = "stretch";
    anchor.style.position = "relative";
    anchor.style.zIndex = "2";

    const isCorrectPosition =
      target instanceof HTMLElement
        ? target.parentElement === anchor.parentElement &&
          target.previousElementSibling === anchor
        : anchor.parentElement === this.page.getDocument().body;

    if (
      target instanceof HTMLElement &&
      target !== anchor &&
      !isCorrectPosition
    ) {
      target.parentElement?.insertBefore(anchor, target);
    } else if (!isCorrectPosition) {
      this.page.getDocument().body.appendChild(anchor);
    }

    return anchor;
  }

  private getOrCreateMobileSpeedControlAnchor() {
    const candidates = this.getMobileSpeedControlAnchorCandidates();
    const currentRuntimeVersion = this.page.getRuntimeVersion();
    const existingAnchor =
      (this.state.mobileSpeedControlAnchor instanceof HTMLElement &&
      this.state.mobileSpeedControlAnchor.isConnected &&
      candidates.includes(this.state.mobileSpeedControlAnchor)
        ? this.state.mobileSpeedControlAnchor
        : candidates.find(
            (candidate) =>
              candidate.getAttribute(YOUTUBE_RUNTIME_VERSION_ATTRIBUTE) ===
              currentRuntimeVersion,
          )) ??
      candidates[0] ??
      null;

    if (existingAnchor instanceof HTMLElement) {
      if (this.state.mobileSpeedControlAnchor !== existingAnchor) {
        existingAnchor.replaceChildren();
      }
      existingAnchor.setAttribute(
        YOUTUBE_RUNTIME_VERSION_ATTRIBUTE,
        currentRuntimeVersion,
      );
      this.removeDuplicateMobileSpeedControlAnchors(existingAnchor);
      return existingAnchor;
    }

    const anchor = this.page.getDocument().createElement("div");
    anchor.id = MOBILE_SPEED_CONTROL_CONTAINER_ID;
    anchor.setAttribute(
      YOUTUBE_RUNTIME_VERSION_ATTRIBUTE,
      currentRuntimeVersion,
    );
    return anchor;
  }

  private checkPlayerButtonMountPoint() {
    if (!this.isPlayerButtonReady()) {
      this.removePlayerButtonMountPoint();
      return;
    }

    const leftControls = this.page
      .getDocument()
      .querySelector<HTMLElement>(".ytp-left-controls");
    if (!leftControls) {
      return;
    }

    let container = this.getReusablePlayerButtonContainer(leftControls);
    if (!container) {
      container = this.page.getDocument().createElement("div");
      container.id = PLAYER_BUTTON_CONTAINER_ID;
    }

    container.classList.add("ytp-time-wrapper");
    container.style.display = "inline-flex";
    container.style.alignItems = "center";

    const wrapper = this.ensurePlayerButtonWrapper(container, leftControls);
    this.removeDuplicatePlayerButtonMountPoints(container, wrapper);

    if (this.state.playerButtonMountPoint !== container) {
      this.setState({
        playerButtonMountPoint: container,
      });
    }
  }

  private getPlayerButtonContainers() {
    return Array.from(
      this.page
        .getDocument()
        .querySelectorAll<HTMLElement>(`#${PLAYER_BUTTON_CONTAINER_ID}`),
    );
  }

  private getPlayerButtonWrappers() {
    return Array.from(
      this.page
        .getDocument()
        .querySelectorAll<HTMLElement>(`#${PLAYER_BUTTON_WRAPPER_ID}`),
    );
  }

  private getReusablePlayerButtonContainer(leftControls: HTMLElement) {
    const containers = this.getPlayerButtonContainers();
    if (this.state.playerButtonMountPoint instanceof HTMLElement) {
      return this.state.playerButtonMountPoint;
    }

    return (
      containers.find(
        (container) => container.closest(".ytp-left-controls") === leftControls,
      ) ??
      containers.find((container) =>
        this.page.getDocument().contains(container),
      ) ??
      null
    );
  }

  private ensurePlayerButtonWrapper(
    container: HTMLElement,
    leftControls: HTMLElement,
  ) {
    let wrapper =
      container.parentElement?.id === PLAYER_BUTTON_WRAPPER_ID
        ? container.parentElement
        : null;

    if (!wrapper) {
      wrapper = this.page.getDocument().createElement("div");
      wrapper.id = PLAYER_BUTTON_WRAPPER_ID;
    }

    wrapper.className = "ytp-chapter-container";
    wrapper.style.paddingTop = "0";

    if (container.parentElement !== wrapper) {
      wrapper.appendChild(container);
    }
    if (wrapper.parentElement !== leftControls) {
      leftControls.appendChild(wrapper);
    }

    return wrapper;
  }

  private removeDuplicatePlayerButtonMountPoints(
    containerToKeep: HTMLElement,
    wrapperToKeep: HTMLElement,
  ) {
    for (const container of this.getPlayerButtonContainers()) {
      if (container !== containerToKeep) {
        container.remove();
      }
    }

    for (const wrapper of this.getPlayerButtonWrappers()) {
      if (wrapper !== wrapperToKeep) {
        wrapper.remove();
      }
    }
  }

  private isPlayerButtonReady() {
    const globalState = this.deps.globalLogic.state;

    return (
      globalState.loadState === "success" &&
      (this.page.isLandingDemoPage() ||
        this.page.isViewerEmbedPage() ||
        this.videoPlayer != null ||
        globalState.csLoadState === "success") &&
      (isYoutubeVideoEntityType(this.page.getCurrentContentEntity()?.type) ||
        this.videoPlayer != null ||
        this.page.isLandingDemoPage() ||
        this.page.isViewerEmbedPage())
    );
  }

  private removePlayerButtonMountPoint() {
    for (const wrapper of this.getPlayerButtonWrappers()) {
      wrapper.remove();
    }

    for (const container of this.getPlayerButtonContainers()) {
      if (container.isConnected) {
        container.remove();
      }
    }

    if (this.state.playerButtonMountPoint != null) {
      this.setState({
        playerButtonMountPoint: null,
      });
    }
  }

  private removeMobileSpeedControlAnchor() {
    const anchor = this.page
      .getDocument()
      .getElementById(MOBILE_SPEED_CONTROL_CONTAINER_ID);
    if (anchor instanceof HTMLElement) {
      anchor.remove();
    }

    if (this.state.mobileSpeedControlAnchor != null) {
      this.setState({ mobileSpeedControlAnchor: null });
    }
  }

  toggleInterface() {
    if (this.stopIfRuntimeContextInvalidated()) {
      return;
    }

    const isInterfaceVisible = !this.state.isInterfaceVisible;
    this.setState({ isInterfaceVisible });
    void this.deps.bgModules.settings.setLocalSetting(
      STORAGE_KEYS.isInterfaceVisible,
      isInterfaceVisible,
    );
  }

  setPlaybackSpeed(speed: number) {
    if (!Number.isFinite(speed)) {
      return;
    }

    const steppedSpeed = normalizePlaybackSpeed(speed);

    this.hasStoredPlaybackSpeed = true;
    this.setState({ playbackSpeed: steppedSpeed });
    this.applyPlaybackSpeedToPlayer({ forcePageSync: true });
    if (!this.isVideoPlayerConnected()) {
      void this.findVideoPlayer(this.initGeneration);
    }
    void this.deps.bgModules.settings.setLocalSetting(
      STORAGE_KEYS.playbackSpeed,
      steppedSpeed,
    );
  }

  private applyPlaybackSpeedToPlayer(options?: { forcePageSync?: boolean }) {
    const speed = this.state.playbackSpeed;
    this.videoPlayer?.setPlaybackRate?.(speed);
    if (!this.page.isYoutubePage()) {
      return;
    }
    const shouldSyncPage =
      options?.forcePageSync === true ||
      !this.hasSyncedPagePlaybackRateThisSession ||
      this.lastSyncedPagePlaybackRate !== speed;
    if (shouldSyncPage) {
      this.schedulePagePlaybackSpeedSync(speed);
    }
  }

  private schedulePagePlaybackSpeedSync(speed: number) {
    if (
      typeof this.deps.bgModules.youtubeTranscripts?.setPagePlaybackRate !==
      "function"
    ) {
      return;
    }

    if (this.pagePlaybackRateSyncInFlight) {
      this.pendingPagePlaybackRateSync = speed;
      return;
    }

    const generation = this.initGeneration;
    const signal = this.signal;
    this.pagePlaybackRateSyncInFlight = true;
    this.hasSyncedPagePlaybackRateThisSession = true;
    this.lastSyncedPagePlaybackRate = speed;

    void (async () => {
      let rateToSync: number | null = speed;
      try {
        while (rateToSync != null && this.isCurrentGeneration(generation)) {
          this.pendingPagePlaybackRateSync = null;
          this.lastSyncedPagePlaybackRate = rateToSync;
          await this.deps.bgModules.youtubeTranscripts.setPagePlaybackRate(
            rateToSync,
          );
          rateToSync = this.pendingPagePlaybackRateSync;
        }
      } catch {
        if (!signal.aborted && this.isCurrentGeneration(generation)) {
          this.hasSyncedPagePlaybackRateThisSession = false;
          this.currentInputs.events.emitDetached({
            type: "showError",
            errorCategory: "yellow",
            message: "Could not sync the playback speed with YouTube.",
          });
        }
      } finally {
        if (this.isCurrentGeneration(generation)) {
          this.pagePlaybackRateSyncInFlight = false;
        }
      }
    })();
  }

  async fetchTranscript() {
    const videoId = this.getVideoMetadata()?.videoId;
    if (!videoId) return;

    const signal = this.signal;
    let taskFailure: { error: unknown } | undefined;
    await this.executeTask("loadTranscript", async () => {
      try {
        const result =
          await this.deps.bgModules.youtubeTranscripts.fetchTranscript(
            videoId,
            "en", // Default to English for now
          );
        if (signal.aborted) {
          return;
        }
        const transcript = result?.transcript;
        if (transcript) {
          const clustered = clusterTranscript({
            transcript,
            minDuration: 25,
            maxDuration: 40,
          });

          const grouped: DisplayTranscriptSegment[] = clustered.map((seg) => ({
            offset: formatSecondsToHHMMSS(seg.offset),
            duration: seg.duration,
            text: seg.text,
          }));

          this.setState({
            transcript: grouped,
            showTranscript: "success",
            loadTranscriptState: "success",
          });
        } else {
          this.setState({
            showTranscript: "error",
            loadTranscriptState: "success",
          });
        }
      } catch (error) {
        if (signal.aborted) {
          return;
        }
        taskFailure = { error };
        throw error;
      }
    });
    if (taskFailure) throw taskFailure.error;
  }

  async toggleTranscript() {
    if (
      this.state.showTranscript === "pristine" &&
      this.state.loadTranscriptState !== "running"
    ) {
      this.setState({ showTranscript: "running" });
      await this.fetchTranscript();
    } else if (this.state.showTranscript !== "pristine") {
      this.setState({
        showTranscript: "pristine",
      });
    }
  }

  openTranscriptInSidebar = () => {
    const videoMetadata = this.getVideoMetadata();
    const videoId = videoMetadata?.videoId;

    if (!videoId) {
      this.currentInputs.events.emitDetached({
        type: "showError",
        errorCategory: "yellow",
        message: "No YouTube video found for transcript",
      });
      return;
    }

    this.currentInputs.events.emitDetached({
      type: "sidebarOpen",
      route: "transcript",
      mode: "sidebar",
      forceOpen: true,
      readerContent: {
        type: "youtube-transcript",
        videoId,
        sourceUrl: videoMetadata.videoUrl,
        title: videoMetadata.videoTitle,
      },
    });
    if (isOnboardingYoutubeUrl(videoMetadata.videoUrl)) {
      this.currentInputs.events.emitDetached({
        type: "onboarding_completeSubsteps",
        substepIds: ["show-transcript-youtube"],
      });
    }
  };

  createAnnotation = async (options?: { shiftKey?: boolean }) => {
    await this.addNoteFromRange(options);
  };

  takeSnapshot = async () => {
    if (this.page.getViewerIntegration() || !this.page.isYoutubePage()) {
      this.deps.globalLogic.showFullScreenOverlay(
        "extension-only-feature",
        undefined,
        "shadow-root",
      );
      return;
    }

    const signal = this.signal;
    let taskFailure: { error: unknown } | undefined;
    await this.executeTask("takeSnapshotLoad", async () => {
      try {
        const player = this.videoPlayer;
        const currentContent = this.page.getCurrentContentEntity();
        if (!player || !currentContent) {
          return;
        }

        const contentId = currentContent.id;
        const externalId =
          currentContent.external_id ?? this.getVideoMetadata()?.videoId;
        if (!contentId) {
          return;
        }
        if (!externalId) {
          return;
        }

        const currentTime = player.getCurrentTime();
        const { timelineSelection, videoDuration } = this.state;
        const [from, to] = timelineSelection;
        const startTime = currentTime ?? ((from ?? 0) / 100) * videoDuration;
        const endTime = to == null ? undefined : (to / 100) * videoDuration;
        const sourceUrl = this.page.getSourceUrl();
        const sourceTitle = this.page.getDocument().title;
        const screenshot = await player.getScreenshot();
        if (signal.aborted || !screenshot) {
          return;
        }

        const settings = this.deps.globalLogic.plugins.settings.state.settings;
        const color = settings?.highlightColors.localConfig.defaultColor ?? 1;

        const userId = this.deps.globalLogic.state.user?.id;
        if (!userId) {
          throw new Error("User must be authenticated to save screenshots");
        }

        const imageId = await this.deps.globalLogic.generateImageContentId(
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
        this.deps.globalLogic.addContentEntitiesToCache([selector]);

        const dataUrl = `data:${screenshot.mimeType};base64,${screenshot.base64}`;
        this.deps.globalLogic.addContentEntitiesToCache([
          {
            id: imageId,
            type: "image",
            source_url: dataUrl ?? undefined,
            description: "",
            created_at: Date.now(),
            updated_at: Date.now(),
          },
        ]);

        this.currentInputs.events.emitDetached({
          type: "sidebarOpen",
          tab: "notes",
          selectorReferenceRouting: "new-note",
          initEditor: {
            "memex-reference": {
              contentId: selectorId,
            },
          },
        });
        this.setState({ takeSnapshotLoadState: "success" });
        void this.deps.bgModules.imageSupport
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
            this.currentInputs.events.emitDetached({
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
  };

  updateRange = (timelineSelection: number[]) =>
    this.setState({ timelineSelection });

  summarizeVideo = async (options?: SummarizeVideoOptions) => {
    const signal = this.signal;
    const { videoDuration, timelineSelection } = this.state;
    const [from, to] = timelineSelection;

    let startTime: number | undefined;
    let endTime: number | undefined;
    const hasSelectedRange = from != null && to != null;

    if (hasSelectedRange && !this.isResolvedDuration(videoDuration)) {
      this.currentInputs.events.emitDetached({
        type: "showError",
        errorCategory: "yellow",
        message: "Video duration is still loading. Please try again.",
      });
      return;
    }

    if (hasSelectedRange && this.isResolvedDuration(videoDuration)) {
      startTime = (from / 100) * videoDuration;
      endTime = (to / 100) * videoDuration;
    }

    const videoMetadata = this.getVideoMetadata();
    const videoId = videoMetadata?.videoId;
    if (!videoId) return;

    const settings = this.deps.globalLogic.plugins.settings.state.settings;
    if (
      !hasSelectedRange &&
      isOnboardingYoutubeVideoId(videoId) &&
      !hasConnectedAIProvider(settings?.aiChat.config.aiProviderConnections)
    ) {
      this.openOnboardingDemoSummary();
      return;
    }

    const videoEntity = this.cacheVideoLocally(videoId);
    const contentId = videoEntity.id;

    const color = settings?.highlightColors.localConfig.defaultColor ?? 1;

    let selectorId: string | undefined;

    if (startTime != null) {
      const userId = this.deps.globalLogic.state.user?.id;
      if (!userId) {
        throw new Error(
          "User must be authenticated to create video range selectors",
        );
      }

      selectorId = await mapUserTimedSelectorContentIdDeterministic({
        externalId: videoId,
        selectorType: "media_range",
        startTime,
        ...(endTime != null ? { endTime } : {}),
      });
      if (signal.aborted) {
        return;
      }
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

      this.deps.globalLogic.addContentEntitiesToCache([selector]);
    }
    this.currentInputs.events.emitDetached({
      type: "sidebarOpen",
      tab: "summarize",
      selectorReferenceRouting: "last-active-editor",
      initEditor: {
        "memex-reference": {
          contentId: selectorId ?? contentId,
        },
      },
      instantExecute:
        options?.adjustPrompt === true ? false : !this.page.hasActiveAIChat(),
    });
  };

  // Shows the pre-made summary thread so new users see a summary before connecting their own AI.
  private openOnboardingDemoSummary() {
    this.currentInputs.events.emitDetached({
      type: "sidebarOpen",
      route: "agent-chat",
      mode: "sidebar",
      forceOpen: true,
      skipProviderGate: true,
      threadId: getOnboardingYoutubeSummaryThreadId(getApiUrl()),
    });
    this.currentInputs.events.emitDetached({
      type: "onboarding_completeSubsteps",
      substepIds: ["summarize-youtube"],
    });
  }

  private prepareCachedVideoForSave(videoId: string) {
    const videoEntity = this.cacheVideoLocally(videoId);

    this.deps.globalLogic.activateViewerContent(videoEntity.id, {
      readyForStorageOps: true,
    });
  }

  private findCachedYoutubeEntity(
    videoId: string,
  ): (YoutubeVideoLikeContentEntity & { unsaved?: boolean }) | undefined {
    const currentContentEntity = this.page.getCurrentContentEntity();
    if (
      currentContentEntity &&
      isYoutubeVideoEntityType(currentContentEntity.type) &&
      (currentContentEntity.external_id === videoId ||
        currentContentEntity.id === videoId ||
        extractYoutubeIdFromUrl(currentContentEntity.url ?? "") === videoId)
    ) {
      return currentContentEntity as YoutubeVideoLikeContentEntity & {
        unsaved?: boolean;
      };
    }

    const directEntity = this.deps.globalLogic.state.contentEntities[videoId];
    if (isYoutubeVideoEntityType(directEntity?.type)) {
      return directEntity as YoutubeVideoLikeContentEntity & {
        unsaved?: boolean;
      };
    }

    return Object.values(this.deps.globalLogic.state.contentEntities).find(
      (
        entity,
      ): entity is YoutubeVideoLikeContentEntity & {
        unsaved?: boolean;
      } => {
        return (
          isYoutubeVideoEntityType(entity?.type) &&
          (entity.external_id === videoId ||
            extractYoutubeIdFromUrl(entity.url ?? "") === videoId)
        );
      },
    );
  }

  private cacheVideoLocally(
    videoId: string,
  ): YoutubeVideoLikeContentEntity & { unsaved?: boolean } {
    const cachedEntity = this.findCachedYoutubeEntity(videoId);
    if (cachedEntity) {
      return cachedEntity;
    }

    const videoMetadata = this.getVideoMetadata();
    const now = Date.now();
    const videoEntity: YoutubeContentEntity & { unsaved: true } = {
      id: mapSharedContentIdDeterministicSync({
        type: "youtube",
        externalId: videoId,
      }),
      type: "youtube",
      external_id: videoId,
      url:
        videoMetadata?.videoUrl ?? "https://www.youtube.com/watch?v=" + videoId,
      title: videoMetadata?.videoTitle ?? "",
      description: videoMetadata?.videoChannel ?? "",
      published_at: now,
      unsaved: true,
      created_at: now,
      updated_at: now,
    };

    this.deps.globalLogic.addContentEntitiesToCache([videoEntity]);
    return videoEntity;
  }

  saveVideo = async () => {
    if (this.page.isYoutubePage()) {
      const { csLoadState } = this.deps.globalLogic.state;
      const currentContentEntity = this.page.getCurrentContentEntity();
      if (
        csLoadState !== "success" ||
        !isYoutubeVideoEntityType(currentContentEntity?.type)
      ) {
        return;
      }
    }

    const videoMetadata = this.getVideoMetadata();
    let videoId = videoMetadata?.videoId;

    if (
      (!this.page.isYoutubePage() ||
        this.page.getCurrentContentEntity()?.unsaved === true) &&
      videoId
    ) {
      this.prepareCachedVideoForSave(videoId);
      void this.deps.globalLogic.saveCurrentPage();

      if (this.page.isTutorialPage()) {
        this.currentInputs.events.emitDetached({
          type: "sidebarOpen",
          tab: "search",
        });
      } else {
        this.currentInputs.events.emitDetached({
          type: "sidebarOpen",
          tab: "notes",
        });
      }
      return;
    }

    void this.deps.globalLogic.saveCurrentPage();
  };

  jumpToTime = (time: number) => {
    this.lastSeekTime = time;
    this.lastSeekTimestamp = Date.now();
    this.setState({
      videoTime: time,
      hasVideoStarted: time > 0 || this.state.hasVideoStarted,
    });
    if (this.videoPlayer) {
      this.pendingJumpTime = null;
      this.videoPlayer.setCurrentTime(time, { preservePlayback: true });
      return;
    }

    this.pendingJumpTime = time;
    void this.findVideoPlayerWithRetry(this.initGeneration);
  };

  addNoteFromRange = async (options?: {
    shiftKey?: boolean;
    useCurrentTime?: boolean;
    selectorReferenceRouting?: "new-note" | "last-active-editor";
  }) => {
    const signal = this.signal;
    if (this.shouldBlockEmbedNoteUntilPlayback()) {
      return;
    }

    const selectorReferenceRouting =
      options?.selectorReferenceRouting ??
      (options?.shiftKey ? "last-active-editor" : "new-note");
    // Resolve the concrete editor before async selector creation and sidebar
    // routing can move focus to the permanent new-note composer.
    const targetEditorId =
      selectorReferenceRouting === "last-active-editor"
        ? this.page.getActiveNotesEditorId()
        : null;

    const { videoDuration, timelineSelection } = this.state;
    const [from, to] = timelineSelection;

    let startTime: number | undefined;
    let endTime: number | undefined;
    const hasSelectedRange = options?.useCurrentTime !== true && from != null;

    if (hasSelectedRange && !this.isResolvedDuration(videoDuration)) {
      this.currentInputs.events.emitDetached({
        type: "showError",
        errorCategory: "yellow",
        message: "Video duration is still loading. Please try again.",
      });
      return;
    }

    if (hasSelectedRange && this.isResolvedDuration(videoDuration)) {
      startTime = (from / 100) * videoDuration;
      endTime = to == null ? undefined : (to / 100) * videoDuration;
    }

    if (startTime == null) {
      startTime = this.videoPlayer?.getCurrentTime();
    }
    if (startTime == null) {
      throw new Error("Failed to resolve video timestamp for selector");
    }

    const videoMetadata = this.getVideoMetadata();
    let videoId = videoMetadata?.videoId;
    if (!videoId) return;

    const videoEntity = this.cacheVideoLocally(videoId);
    const contentId = videoEntity.id;
    const settings = this.deps.globalLogic.plugins.settings.state.settings;
    const color = settings?.highlightColors.localConfig.defaultColor ?? 1;

    const userId = this.deps.globalLogic.state.user?.id;
    if (!userId) {
      throw new Error(
        "User must be authenticated to create video range selectors",
      );
    }

    const selectorId = await mapUserTimedSelectorContentIdDeterministic({
      externalId: videoId,
      selectorType: "media_range",
      startTime,
      ...(endTime != null ? { endTime } : {}),
    });
    if (signal.aborted) {
      return;
    }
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

    this.deps.globalLogic.addContentEntitiesToCache([selector]);

    if (
      hasSelectedRange &&
      startTime != null &&
      endTime != null &&
      endTime > startTime
    ) {
      this.currentInputs.events.emitDetached({
        type: "onboarding_completeSubsteps",
        substepIds: ["range-note"],
      });
    } else if (startTime != null) {
      this.currentInputs.events.emitDetached({
        type: "onboarding_completeSubsteps",
        substepIds: ["timestamp-note"],
      });
    }

    this.currentInputs.events.emitDetached({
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
  };

  private removeInjectedUI() {
    this.initGeneration += 1;
    this.restoreMobileAppStyles();
    this.restoreMobileBodyStyles();
    if (this.page.isMobile()) {
      this.cancelPendingMobileMountPublish();
      this.cancelPendingMobileYoutubeCleanup();
      this.pendingMobileMainMountGeneration = null;
      this.mobileYoutubeChromeCleanupGeneration = null;
    }

    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }

    this.resetVideoSession();

    for (const mainContainer of this.getMainMountPointCandidates()) {
      mainContainer.remove();
    }

    this.removePlayerButtonMountPoint();
    this.removeMobileSpeedControlAnchor();

    const chapterButtonContainer = this.page
      .getDocument()
      .getElementById("memex-chapter-summarize-container");
    if (chapterButtonContainer) {
      chapterButtonContainer.remove();
    }

    this.setState({
      mountPoint: null,
      mobileSpeedControlAnchor: null,
      playerButtonMountPoint: null,
      chapterButtonMountPoint: null,
    });
  }
}
