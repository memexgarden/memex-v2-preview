import { Logic } from "@app/common/features/core/logic/logic";
import { ADD_NOTE_BEFORE_PLAYBACK_TOOLTIP } from "./constants";
import { isYoutubeVideoEntityType } from "../../utils/youtube-injection-surface";
import {
  getCurrentViewerYoutubeInjectionIntegration,
  subscribeToViewerYoutubeInjectionIntegration,
} from "@/features/content-viewer";
import { createYouTubeInjectionInitialState } from "./youtube-injection-initial-state";
import { createYoutubeMainMount } from "./youtube-main-mount";
import { takeYoutubeSnapshot } from "./youtube-snapshot";
import {
  fetchYoutubeTranscript,
  openYoutubeTranscriptInSidebar,
  toggleYoutubeTranscript,
} from "./youtube-transcript";
import {
  createYoutubeVideoCache,
  type YoutubeVideoMetadata,
} from "./youtube-video-cache";
import {
  addYoutubeNoteFromRange,
  summarizeYoutubeVideo,
  type SummarizeVideoOptions,
} from "./youtube-video-notes";
import { createYoutubePlayerSettings } from "./youtube-player-settings";
import { createYoutubeVideoSession } from "./youtube-video-session";
import { createYoutubeMobileMount } from "./youtube-mobile-mount";
import { createYoutubeMountObserver } from "./youtube-mount-observer";
import { createYoutubePlayerButtonMount } from "./youtube-player-button-mount";
import { createYoutubeInjectionPage } from "./youtube-injection-page";
import type {
  YouTubeInjectionCore,
  YouTubeInjectionLogicDeps,
  YouTubeInjectionLogicProps,
  YouTubeInjectionLogicState,
} from "./youtube-injection-types";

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
  private readonly playerSettings = createYoutubePlayerSettings({
    ...this.core,
    page: this.page,
    getPlayer: () => this.session.getPlayer(),
    getActiveVideoId: () => this.session.getActiveVideoId(),
    getGeneration: () => this.initGeneration,
    isCurrentGeneration: (generation) => this.isCurrentGeneration(generation),
    stopIfRuntimeContextInvalidated: () =>
      this.stopIfRuntimeContextInvalidated(),
    findPlayerIfDisconnected: () => {
      if (!this.session.isPlayerConnected()) {
        void this.session.findVideoPlayer(this.initGeneration);
      }
    },
  });
  private readonly session = createYoutubeVideoSession({
    ...this.core,
    page: this.page,
    playerSettings: this.playerSettings,
    getGeneration: () => this.initGeneration,
    isCurrentGeneration: (generation) => this.isCurrentGeneration(generation),
    isCurrentYoutubeContent: () => this.isCurrentYoutubeContent(),
    checkMountPoints: () => this.checkMountPoints(),
  });
  private readonly videoCache = createYoutubeVideoCache({
    ...this.core,
    page: this.page,
    getPlayer: () => this.session.getPlayer(),
  });
  private readonly transcriptContext = {
    ...this.core,
    videoCache: this.videoCache,
  };
  private readonly mainMount = createYoutubeMainMount({
    ...this.core,
    page: this.page,
  });
  private readonly mobileMount = createYoutubeMobileMount({
    ...this.core,
    page: this.page,
    mainMount: this.mainMount,
    isCurrentGeneration: (generation) => this.isCurrentGeneration(generation),
    isCurrentYoutubeContent: () => this.isCurrentYoutubeContent(),
    hasVideoPlayer: () => this.session.getPlayer() != null,
  });
  private readonly playerButton = createYoutubePlayerButtonMount({
    ...this.core,
    page: this.page,
    hasVideoPlayer: () => this.session.getPlayer() != null,
  });
  private readonly observer = createYoutubeMountObserver({
    getDocument: () => this.page.getDocument(),
    consumeInternalRemoval: (container) =>
      this.mainMount.consumeInternalRemoval(container),
    isCurrentGeneration: (generation) => this.isCurrentGeneration(generation),
    onPageChange: (generation) => {
      this.checkMountPoints();
      if (!this.session.isPlayerConnected()) {
        void this.session.findVideoPlayer(generation);
      }
    },
  });

  private connected = false;
  private disconnectEvents: (() => void) | null = null;

  connectInjection = (): (() => void) => {
    this.connected = true;
    void this.refreshVideoSession();
    return this.disconnectInjection;
  };

  private initGeneration = 0;
  private listenersSet = false;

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

    this.observer.disconnect();
    this.mobileMount.restoreAppStyles();
    this.mobileMount.restoreBodyStyles();
    return true;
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
      this.mobileMount.cancelPending();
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
          this.videoCache.applySaveFeedback(event.entity);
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

    if (!(await this.playerSettings.load(generation))) {
      return;
    }

    this.observer.disconnect();
    if (this.isCurrentYoutubeContent()) {
      this.observer.start(this.initGeneration);
    }
    this.checkMountPoints();

    void this.session.findVideoPlayerWithRetry(generation);
  }

  private resetVideoSession() {
    this.session.reset();
    this.playerSettings.reset();
  }

  private isCurrentGeneration(generation: number) {
    return (
      !this.signal.aborted &&
      this.connected &&
      generation === this.initGeneration
    );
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

  private hasEmbedVideoStarted() {
    return this.state.hasVideoStarted || this.session.hasCurrentVideoStarted();
  }

  private shouldBlockEmbedNoteUntilPlayback() {
    return this.page.isEmbedSurface() && !this.hasEmbedVideoStarted();
  }

  private isCurrentYoutubeContent() {
    return (
      isYoutubeVideoEntityType(this.page.getCurrentContentEntity()?.type) ||
      this.session.getPlayer() != null ||
      this.page.isYoutubePage() ||
      this.page.isTutorialPage() ||
      this.page.isLandingDemoPage() ||
      this.page.isViewerEmbedPage() ||
      this.page.getViewerIntegration() != null
    );
  }

  getVideoMetadata(): YoutubeVideoMetadata | undefined {
    return this.videoCache.getVideoMetadata();
  }

  private checkMountPoints() {
    if (this.stopIfRuntimeContextInvalidated()) {
      return;
    }

    if (!this.isCurrentYoutubeContent()) {
      this.removeInjectedUI();
      return;
    }

    if (!this.mobileMount.isPlayerLoaded()) {
      this.mobileMount.hideAppWhileWaitingForPlayer();
      return;
    }
    this.mobileMount.restoreAppStyles();

    if (
      !this.session.getPlayer() &&
      !this.page.isYoutubePage() &&
      !this.page.isTutorialPage() &&
      !this.page.isLandingDemoPage() &&
      !this.page.isViewerEmbedPage()
    ) {
      return;
    }
    this.checkMainMountPoint();
    if (this.page.isMobile()) {
      this.playerButton.remove();
    } else {
      this.mobileMount.removeSpeedControlAnchor();
      this.playerButton.check();
    }
  }

  private checkMainMountPoint() {
    const explicitViewerMountPoint = this.page.getViewerActionBarMountPoint();
    if (explicitViewerMountPoint || !this.page.isMobile()) {
      this.mobileMount.restoreBodyStyles();
    }
    if (explicitViewerMountPoint) {
      explicitViewerMountPoint.style.width = "100%";
      if (this.state.mountPoint !== explicitViewerMountPoint) {
        this.setState({ mountPoint: explicitViewerMountPoint });
      }
      return;
    }

    const existingContainer = this.mainMount.getExisting();

    if (this.page.isMobile()) {
      if (!this.mobileMount.isPlayerLoaded()) {
        this.mobileMount.hideAppWhileWaitingForPlayer();
        return;
      }
      this.mobileMount.checkMainMountPoint(
        existingContainer,
        this.initGeneration,
      );
      return;
    }

    this.mainMount.checkDesktop(existingContainer);
  }

  syncMountPoints = () => {
    this.checkMountPoints();
  };

  toggleInterface() {
    this.playerSettings.toggleInterface();
  }

  setPlaybackSpeed(speed: number) {
    this.playerSettings.setPlaybackSpeed(speed);
  }

  async fetchTranscript() {
    await fetchYoutubeTranscript(this.transcriptContext);
  }

  async toggleTranscript() {
    await toggleYoutubeTranscript(this.transcriptContext);
  }

  openTranscriptInSidebar = () =>
    openYoutubeTranscriptInSidebar({
      ...this.core,
      videoCache: this.videoCache,
    });

  createAnnotation = async (options?: { shiftKey?: boolean }) => {
    await this.addNoteFromRange(options);
  };

  takeSnapshot = async () => {
    await takeYoutubeSnapshot({
      ...this.core,
      page: this.page,
      videoCache: this.videoCache,
      getPlayer: () => this.session.getPlayer(),
    });
  };

  updateRange = (timelineSelection: number[]) =>
    this.setState({ timelineSelection });

  summarizeVideo = async (options?: SummarizeVideoOptions) => {
    await summarizeYoutubeVideo(
      { ...this.core, page: this.page, videoCache: this.videoCache },
      options,
    );
  };

  // Shows the pre-made summary thread so new users see a summary before connecting their own AI.
  saveVideo = async () => {
    this.videoCache.saveVideo();
  };

  jumpToTime = (time: number) => this.session.jumpToTime(time);

  addNoteFromRange = async (options?: {
    shiftKey?: boolean;
    useCurrentTime?: boolean;
    selectorReferenceRouting?: "new-note" | "last-active-editor";
  }) => {
    await addYoutubeNoteFromRange(
      {
        ...this.core,
        page: this.page,
        videoCache: this.videoCache,
        shouldBlockEmbedNote: () => this.shouldBlockEmbedNoteUntilPlayback(),
        getPlayer: () => this.session.getPlayer(),
      },
      options,
    );
  };

  private removeInjectedUI() {
    this.initGeneration += 1;
    this.mobileMount.restoreAppStyles();
    this.mobileMount.restoreBodyStyles();
    if (this.page.isMobile()) {
      this.mobileMount.cancelPending();
    }

    this.observer.disconnect();

    this.resetVideoSession();

    for (const mainContainer of this.mainMount.getCandidates()) {
      mainContainer.remove();
    }

    this.playerButton.remove();
    this.mobileMount.removeSpeedControlAnchor();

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
