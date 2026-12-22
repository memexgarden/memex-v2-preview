import { attachUiStylesToShadowRoot } from "@/features/ui-theme/utils/shadow-root-styles";
import { ICON_EXT_PATH_REGISTRY } from "@/features/icons/utils/constants";
import { getMemexUrl } from "@/features/core/utils/memex-url-utils";
import { resolveVideoOverlayHost } from "./video-overlay-host";
import {
  MAX_PLAYBACK_RATE,
  MIN_PLAYBACK_RATE,
  clamp,
  formatPlaybackRate,
  formatTime,
  getFiniteDuration,
  getPlaybackRate,
  getVolume,
} from "./video-values";
import { retainPositionedHost, type PositionedHosts } from "./positioned-host";
import {
  CONTROLLER_HEIGHT_PX,
  getControllerPlacement,
  rectContainsPoint,
  shouldShowController,
} from "./controller-placement";

const CONTROLLER_ATTRIBUTE = "data-memex-instagram-video-progress-controller";

const PLAYBACK_RATE_STEP = 0.25;
const FLYOUT_CLOSE_DELAY_MS = 500;

export class VideoProgressController {
  private readonly root = document.createElement("div");
  private readonly host: HTMLElement;
  private readonly releasePositionedHost: () => void;
  private readonly memexMark = document.createElement("button");
  private readonly memexIcon = document.createElement("img");
  private readonly rangeInput = document.createElement("input");
  private readonly timeLabel = document.createElement("span");
  private readonly speedControl = document.createElement("div");
  private readonly speedButton = document.createElement("button");
  private readonly speedPanel = document.createElement("div");
  private readonly speedInput = document.createElement("input");
  private readonly speedLabel = document.createElement("span");
  private readonly volumeControl = document.createElement("div");
  private readonly volumeButton = document.createElement("button");
  private readonly volumeIcon = document.createElement("span");
  private readonly volumePanel = document.createElement("div");
  private readonly volumeInput = document.createElement("input");
  private readonly muteButton = document.createElement("button");
  private isSeeking = false;
  private isHovered = false;
  private speedPanelCloseTimeout: number | null = null;
  private volumePanelCloseTimeout: number | null = null;

  private readonly stopInstagramInteraction = (event: Event) => {
    event.stopPropagation();
  };

  private readonly preventInstagramDrag = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
  };

  private readonly handleRangeInput = (event: Event) => {
    event.stopPropagation();

    const duration = getFiniteDuration(this.video);
    if (duration == null) {
      return;
    }

    this.isSeeking = true;
    const nextTime = clamp(Number(this.rangeInput.value), 0, duration);
    this.video.currentTime = nextTime;
    this.updateDisplay();
  };

  private readonly handleSeekStart = (event: Event) => {
    event.stopPropagation();
    this.isSeeking = true;
  };

  private readonly handleSeekEnd = () => {
    this.isSeeking = false;
    this.updateDisplay();
  };

  private readonly showSpeedPanel = () => {
    this.hideVolumePanel();
    this.cancelSpeedPanelClose();
    this.speedPanel.style.display = "flex";
  };

  private readonly scheduleSpeedPanelClose = () => {
    this.cancelSpeedPanelClose();
    this.speedPanelCloseTimeout = window.setTimeout(() => {
      this.hideSpeedPanel();
    }, FLYOUT_CLOSE_DELAY_MS);
  };

  private readonly hideSpeedPanel = () => {
    this.cancelSpeedPanelClose();
    this.speedPanel.style.display = "none";
  };

  private readonly showVolumePanel = () => {
    this.hideSpeedPanel();
    this.cancelVolumePanelClose();
    this.volumePanel.style.display = "flex";
  };

  private readonly scheduleVolumePanelClose = () => {
    this.cancelVolumePanelClose();
    this.volumePanelCloseTimeout = window.setTimeout(() => {
      this.hideVolumePanel();
    }, FLYOUT_CLOSE_DELAY_MS);
  };

  private readonly hideVolumePanel = () => {
    this.cancelVolumePanelClose();
    this.volumePanel.style.display = "none";
  };

  private readonly handleSpeedInput = (event: Event) => {
    event.stopPropagation();

    const playbackRate = clamp(
      Number(this.speedInput.value),
      MIN_PLAYBACK_RATE,
      MAX_PLAYBACK_RATE,
    );
    this.video.playbackRate = playbackRate;
    this.updateSpeedDisplay(playbackRate);
  };

  private readonly handleVolumeInput = (event: Event) => {
    event.stopPropagation();

    const volume = clamp(Number(this.volumeInput.value), 0, 1);
    this.video.volume = volume;
    this.updateVolumeDisplay();
  };

  private readonly handleMuteToggle = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();

    this.deps.onMutedPreferenceChange(!this.video.muted);
  };

  private readonly handleOpenDashboard = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();

    const dashboardUrl = getMemexUrl("/dashboard");
    window.open(dashboardUrl, "_blank", "noopener,noreferrer");
  };

  private readonly handleVideoVolumeChange = () => {
    if (this.enforceMutedPreference()) {
      return;
    }

    this.updateDisplay();
  };

  private readonly updateDisplay = () => {
    this.enforceMutedPreference();

    const duration = getFiniteDuration(this.video);
    const currentTime = Number.isFinite(this.video.currentTime)
      ? this.video.currentTime
      : 0;

    this.rangeInput.disabled = duration == null;
    this.rangeInput.max = duration == null ? "0" : String(duration);

    if (!this.isSeeking) {
      this.rangeInput.value =
        duration == null ? "0" : String(clamp(currentTime, 0, duration));
    }

    this.timeLabel.textContent =
      duration == null
        ? formatTime(currentTime)
        : `${formatTime(currentTime)} / ${formatTime(duration)}`;

    this.updateSpeedDisplay(getPlaybackRate(this.video));
    this.updateVolumeDisplay();
    this.updatePosition();
  };

  constructor(
    private readonly video: HTMLVideoElement,
    private readonly deps: {
      getMutedPreference(): boolean | null;
      onMutedPreferenceChange(muted: boolean): void;
      resolveExtensionUrl(path: string): string;
      positionedHosts: PositionedHosts;
    },
  ) {
    this.host = resolveVideoOverlayHost(video);
    this.releasePositionedHost = retainPositionedHost(
      this.deps.positionedHosts,
      this.host,
    );

    this.root.setAttribute(CONTROLLER_ATTRIBUTE, "true");
    this.root.className =
      "pointer-events-auto absolute z-2147483647 box-border flex items-center gap-2 border bg-background px-2.5 py-1.5 text-foreground";
    this.root.style.display = "none";
    this.root.style.height = `${CONTROLLER_HEIGHT_PX}px`;

    this.memexMark.type = "button";
    this.memexMark.setAttribute("aria-label", "Open Memex dashboard");
    this.memexMark.className =
      "flex size-6 flex-none cursor-pointer items-center justify-center bg-transparent p-0 text-foreground select-none";
    this.memexIcon.src = resolveIconUrl(
      ICON_EXT_PATH_REGISTRY.memexIconOnly,
      this.deps.resolveExtensionUrl,
    );
    this.memexIcon.alt = "";
    this.memexIcon.draggable = false;
    this.memexIcon.className = "pointer-events-none block size-4";
    this.memexMark.append(this.memexIcon);

    this.rangeInput.type = "range";
    this.rangeInput.min = "0";
    this.rangeInput.step = "0.01";
    this.rangeInput.className =
      "m-0 h-5 min-w-0 flex-auto cursor-pointer accent-primary";

    this.timeLabel.className =
      "min-w-18 flex-none text-right whitespace-nowrap text-muted-foreground select-none";

    this.configureSpeedControl();
    this.configureVolumeControl();

    this.root.append(
      this.memexMark,
      this.rangeInput,
      this.timeLabel,
      this.speedControl,
      this.volumeControl,
    );
    const shadowHost = document.createElement("div");
    shadowHost.style.display = "contents";
    const shadowRoot = shadowHost.attachShadow({ mode: "open" });
    attachUiStylesToShadowRoot(shadowRoot);
    shadowRoot.append(this.root);
    this.host.appendChild(shadowHost);

    const mutedPreference = this.deps.getMutedPreference();
    if (mutedPreference != null) {
      this.applyMutedPreference(mutedPreference);
    }

    this.root.addEventListener("click", this.stopInstagramInteraction);
    this.root.addEventListener("dblclick", this.stopInstagramInteraction);
    this.root.addEventListener("pointerdown", this.stopInstagramInteraction);
    this.root.addEventListener("dragstart", this.preventInstagramDrag);
    this.memexMark.addEventListener("click", this.handleOpenDashboard);
    this.rangeInput.addEventListener("pointerdown", this.handleSeekStart);
    this.rangeInput.addEventListener("input", this.handleRangeInput);
    this.rangeInput.addEventListener("change", this.handleSeekEnd);
    this.speedButton.addEventListener("mouseenter", this.showSpeedPanel);
    this.speedButton.addEventListener(
      "mouseleave",
      this.scheduleSpeedPanelClose,
    );
    this.speedPanel.addEventListener("mouseenter", this.showSpeedPanel);
    this.speedPanel.addEventListener("mouseleave", this.hideSpeedPanel);
    this.speedInput.addEventListener("pointerdown", this.handleSeekStart);
    this.speedInput.addEventListener("input", this.handleSpeedInput);
    this.volumeButton.addEventListener("mouseenter", this.showVolumePanel);
    this.volumeButton.addEventListener(
      "mouseleave",
      this.scheduleVolumePanelClose,
    );
    this.volumeButton.addEventListener("click", this.handleMuteToggle);
    this.volumePanel.addEventListener("mouseenter", this.showVolumePanel);
    this.volumePanel.addEventListener("mouseleave", this.hideVolumePanel);
    this.volumeInput.addEventListener("pointerdown", this.handleSeekStart);
    this.volumeInput.addEventListener("input", this.handleVolumeInput);
    this.muteButton.addEventListener("click", this.handleMuteToggle);
    window.addEventListener("pointerup", this.handleSeekEnd, true);

    this.video.addEventListener("loadedmetadata", this.updateDisplay);
    this.video.addEventListener("durationchange", this.updateDisplay);
    this.video.addEventListener("timeupdate", this.updateDisplay);
    this.video.addEventListener("volumechange", this.handleVideoVolumeChange);
    this.video.addEventListener("emptied", this.updateDisplay);
    this.video.addEventListener("ratechange", this.updateDisplay);

    this.updateDisplay();
  }

  applyMutedPreference(muted: boolean) {
    this.video.muted = muted;
    this.updateVolumeDisplay();
  }

  setHovered(isHovered: boolean) {
    this.isHovered = isHovered;
    this.updatePosition();
  }

  updateHover(clientX: number, clientY: number) {
    const videoRect = this.video.getBoundingClientRect();
    const rootRect = this.root.getBoundingClientRect();
    const isOverController =
      this.root.style.display !== "none" &&
      rectContainsPoint(rootRect, clientX, clientY);

    this.setHovered(
      rectContainsPoint(videoRect, clientX, clientY) || isOverController,
    );
  }

  updatePosition() {
    const videoRect = this.video.getBoundingClientRect();
    if (!this.isHovered || !shouldShowController(videoRect)) {
      this.root.style.display = "none";
      this.hideSpeedPanel();
      this.hideVolumePanel();
      return;
    }

    const hostRect = this.host.getBoundingClientRect();
    const { left, top, width } = getControllerPlacement(videoRect, hostRect);

    this.root.style.display = "flex";
    this.root.style.left = `${left}px`;
    this.root.style.top = `${top}px`;
    this.root.style.width = `${width}px`;
  }

  dispose() {
    this.cancelSpeedPanelClose();
    this.cancelVolumePanelClose();

    this.root.removeEventListener("click", this.stopInstagramInteraction);
    this.root.removeEventListener("dblclick", this.stopInstagramInteraction);
    this.root.removeEventListener("pointerdown", this.stopInstagramInteraction);
    this.root.removeEventListener("dragstart", this.preventInstagramDrag);
    this.memexMark.removeEventListener("click", this.handleOpenDashboard);
    this.rangeInput.removeEventListener("pointerdown", this.handleSeekStart);
    this.rangeInput.removeEventListener("input", this.handleRangeInput);
    this.rangeInput.removeEventListener("change", this.handleSeekEnd);
    this.speedButton.removeEventListener("mouseenter", this.showSpeedPanel);
    this.speedButton.removeEventListener(
      "mouseleave",
      this.scheduleSpeedPanelClose,
    );
    this.speedPanel.removeEventListener("mouseenter", this.showSpeedPanel);
    this.speedPanel.removeEventListener("mouseleave", this.hideSpeedPanel);
    this.speedInput.removeEventListener("pointerdown", this.handleSeekStart);
    this.speedInput.removeEventListener("input", this.handleSpeedInput);
    this.volumeButton.removeEventListener("mouseenter", this.showVolumePanel);
    this.volumeButton.removeEventListener(
      "mouseleave",
      this.scheduleVolumePanelClose,
    );
    this.volumeButton.removeEventListener("click", this.handleMuteToggle);
    this.volumePanel.removeEventListener("mouseenter", this.showVolumePanel);
    this.volumePanel.removeEventListener("mouseleave", this.hideVolumePanel);
    this.volumeInput.removeEventListener("pointerdown", this.handleSeekStart);
    this.volumeInput.removeEventListener("input", this.handleVolumeInput);
    this.muteButton.removeEventListener("click", this.handleMuteToggle);
    window.removeEventListener("pointerup", this.handleSeekEnd, true);

    this.video.removeEventListener("loadedmetadata", this.updateDisplay);
    this.video.removeEventListener("durationchange", this.updateDisplay);
    this.video.removeEventListener("timeupdate", this.updateDisplay);
    this.video.removeEventListener(
      "volumechange",
      this.handleVideoVolumeChange,
    );
    this.video.removeEventListener("emptied", this.updateDisplay);
    this.video.removeEventListener("ratechange", this.updateDisplay);

    const shadowRoot = this.root.getRootNode();
    this.root.remove();
    if (shadowRoot instanceof ShadowRoot) shadowRoot.host.remove();
    this.releasePositionedHost();
  }

  private configureSpeedControl() {
    this.speedControl.className = "relative flex flex-none items-center";

    this.speedButton.type = "button";
    this.speedButton.className =
      "inline-flex items-center justify-center h-6 px-1 text-foreground bg-transparent cursor-pointer";

    this.speedPanel.className =
      "absolute right-0 bottom-8 box-border flex w-40 flex-col gap-2 border bg-background p-2.5 text-foreground";
    this.speedPanel.style.display = "none";

    this.speedInput.type = "range";
    this.speedInput.min = String(MIN_PLAYBACK_RATE);
    this.speedInput.max = String(MAX_PLAYBACK_RATE);
    this.speedInput.step = String(PLAYBACK_RATE_STEP);
    this.speedInput.className = "w-full m-0 accent-primary cursor-pointer";

    this.speedLabel.className = "text-center text-muted-foreground select-none";

    this.speedPanel.append(this.speedInput, this.speedLabel);
    this.speedControl.append(this.speedButton, this.speedPanel);
  }

  private configureVolumeControl() {
    this.volumeControl.className = "relative flex flex-none items-center";

    this.volumeButton.type = "button";
    this.volumeButton.setAttribute("aria-label", "Video volume");
    this.volumeButton.className =
      "inline-flex items-center justify-center size-6 text-foreground bg-transparent cursor-pointer";
    this.volumeIcon.setAttribute("aria-hidden", "true");
    this.volumeIcon.className =
      "pointer-events-none block size-4 bg-foreground mask-contain mask-center mask-no-repeat";
    this.volumeButton.append(this.volumeIcon);

    this.volumePanel.className =
      "absolute right-0 bottom-8 box-border flex w-18 flex-col gap-2 border bg-background p-2.5 text-foreground";
    this.volumePanel.style.display = "none";

    this.volumeInput.type = "range";
    this.volumeInput.min = "0";
    this.volumeInput.max = "1";
    this.volumeInput.step = "0.01";
    this.volumeInput.className =
      "m-0 h-28 w-6 cursor-pointer self-center accent-primary";
    this.volumeInput.style.writingMode = "vertical-lr";
    this.volumeInput.style.direction = "rtl";

    this.muteButton.type = "button";
    this.muteButton.className =
      "h-6 w-full cursor-pointer border bg-background px-1.5 py-0 text-foreground";

    this.volumePanel.append(this.volumeInput, this.muteButton);
    this.volumeControl.append(this.volumeButton, this.volumePanel);
  }

  private updateSpeedDisplay(playbackRate: number) {
    const formattedRate = formatPlaybackRate(playbackRate);

    this.speedButton.textContent = `${formattedRate}x`;
    this.speedButton.setAttribute(
      "aria-label",
      `Playback speed ${formattedRate}x`,
    );
    this.speedInput.value = String(playbackRate);
    this.speedLabel.textContent = `${formattedRate}x`;
  }

  private updateVolumeDisplay() {
    const volume = getVolume(this.video);
    const isMuted = this.video.muted;

    this.volumeInput.value = String(volume);
    const speakerIconUrl = resolveIconUrl(
      isMuted
        ? "/public/files/icons/speakerOff.svg"
        : "/public/files/icons/speakerOn.svg",
      this.deps.resolveExtensionUrl,
    );
    this.volumeIcon.style.maskImage = `url("${speakerIconUrl}")`;
    this.volumeIcon.style.webkitMaskImage = `url("${speakerIconUrl}")`;
    this.volumeButton.setAttribute(
      "aria-label",
      isMuted ? "Video muted" : `Video volume ${Math.round(volume * 100)}%`,
    );
    this.muteButton.textContent = isMuted ? "Unmute" : "Mute";
    this.muteButton.setAttribute(
      "aria-label",
      isMuted
        ? "Always unmute Instagram videos"
        : "Always mute Instagram videos",
    );
  }

  private enforceMutedPreference(): boolean {
    const mutedPreference = this.deps.getMutedPreference();
    if (mutedPreference == null || this.video.muted === mutedPreference) {
      return false;
    }

    this.video.muted = mutedPreference;
    this.updateVolumeDisplay();
    return true;
  }

  private cancelSpeedPanelClose() {
    if (this.speedPanelCloseTimeout == null) {
      return;
    }

    window.clearTimeout(this.speedPanelCloseTimeout);
    this.speedPanelCloseTimeout = null;
  }

  private cancelVolumePanelClose() {
    if (this.volumePanelCloseTimeout == null) {
      return;
    }

    window.clearTimeout(this.volumePanelCloseTimeout);
    this.volumePanelCloseTimeout = null;
  }
}

function resolveIconUrl(
  iconPath: string | null,
  resolveExtensionUrl: (path: string) => string,
): string {
  if (!iconPath) {
    return "";
  }

  return resolveExtensionUrl(iconPath);
}
