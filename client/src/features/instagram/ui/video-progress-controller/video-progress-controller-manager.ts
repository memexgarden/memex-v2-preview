import type { PositionedHosts } from "./positioned-host";
import type { InstagramBackgroundRemoteInterface } from "../../logic/types";
import type { WebExtensionServiceInterface } from "@/features/web-extension-api/services";
import { VideoProgressController } from "./video-progress-controller";

const SCROLL_HIDE_DELAY_MS = 220;

export class InstagramVideoProgressControllerManager {
  private controllers = new Map<HTMLVideoElement, VideoProgressController>();
  private readonly positionedHosts: PositionedHosts = new WeakMap();
  private observer: MutationObserver | null = null;
  private scheduledSync: number | null = null;
  private scrollEndTimeout: number | null = null;
  private isScrolling = false;
  private mutedPreference: boolean | null = null;
  private mutedPreferenceSave = Promise.resolve();
  private lastPointerPosition: { clientX: number; clientY: number } | null =
    null;

  constructor(
    private readonly preferences: Pick<
      InstagramBackgroundRemoteInterface,
      "getVideoMutedPreference" | "setVideoMutedPreference"
    >,
    private readonly webExtension: WebExtensionServiceInterface,
    private readonly onPreferenceSaveError: (error: unknown) => void,
  ) {}

  private readonly setMutedPreference = (muted: boolean) => {
    this.mutedPreference = muted;
    this.mutedPreferenceSave = this.mutedPreferenceSave
      .then(() => this.preferences.setVideoMutedPreference(muted))
      .catch(this.onPreferenceSaveError);

    for (const controller of this.controllers.values()) {
      controller.applyMutedPreference(muted);
    }
  };

  private readonly syncVideos = () => {
    this.scheduledSync = null;

    const videos = Array.from(document.querySelectorAll("video"));

    for (const [video, controller] of this.controllers.entries()) {
      if (!document.body?.contains(video)) {
        controller.dispose();
        this.controllers.delete(video);
      }
    }

    for (const video of videos) {
      if (!this.controllers.has(video)) {
        const controller = new VideoProgressController(video, {
          getMutedPreference: () => this.mutedPreference,
          onMutedPreferenceChange: this.setMutedPreference,
          resolveExtensionUrl: (path) => this.webExtension.getRuntimeUrl(path),
          positionedHosts: this.positionedHosts,
        });
        this.controllers.set(video, controller);
      } else if (this.mutedPreference != null) {
        this.controllers.get(video)?.applyMutedPreference(this.mutedPreference);
      }
    }

    this.updateControllersForPointerPosition();
  };

  private readonly scheduleSyncVideos = () => {
    if (this.scheduledSync != null) {
      return;
    }

    this.scheduledSync = window.requestAnimationFrame(this.syncVideos);
  };

  private readonly handleScroll = () => {
    this.isScrolling = true;
    for (const controller of this.controllers.values()) {
      controller.setHovered(false);
    }

    if (this.scrollEndTimeout != null) {
      window.clearTimeout(this.scrollEndTimeout);
    }

    this.scrollEndTimeout = window.setTimeout(() => {
      this.scrollEndTimeout = null;
      this.isScrolling = false;
      this.updateControllersForPointerPosition();
    }, SCROLL_HIDE_DELAY_MS);
  };

  private readonly updateControllerPositions = () => {
    this.updateControllersForPointerPosition();
  };

  private readonly updatePointerPosition = (event: PointerEvent) => {
    this.lastPointerPosition = {
      clientX: event.clientX,
      clientY: event.clientY,
    };
    this.updateControllersForPointerPosition();
  };

  private readonly clearPointerPosition = () => {
    this.lastPointerPosition = null;

    for (const controller of this.controllers.values()) {
      controller.setHovered(false);
    }
  };

  private updateControllersForPointerPosition() {
    if (this.isScrolling) {
      for (const controller of this.controllers.values()) {
        controller.setHovered(false);
      }
      return;
    }

    if (this.lastPointerPosition == null) {
      for (const controller of this.controllers.values()) {
        controller.updatePosition();
      }
      return;
    }

    const { clientX, clientY } = this.lastPointerPosition;
    for (const controller of this.controllers.values()) {
      controller.updateHover(clientX, clientY);
    }
  }

  start() {
    void this.preferences
      .getVideoMutedPreference()
      .then((muted) => {
        if (this.mutedPreference != null) {
          return;
        }
        this.mutedPreference = muted;
        if (muted != null) {
          for (const controller of this.controllers.values()) {
            controller.applyMutedPreference(muted);
          }
        }
      })
      .catch(() => {});
    this.syncVideos();

    this.observer = new MutationObserver((mutations) => {
      const shouldSync = mutations.some((mutation) =>
        Array.from(mutation.addedNodes)
          .concat(Array.from(mutation.removedNodes))
          .some((node) => nodeContainsVideo(node)),
      );

      if (shouldSync) {
        this.scheduleSyncVideos();
      }
    });

    if (document.body) {
      this.observer.observe(document.body, {
        childList: true,
        subtree: true,
      });
    }

    window.addEventListener("scroll", this.handleScroll, {
      passive: true,
    });
    window.addEventListener("resize", this.updateControllerPositions, {
      passive: true,
    });
    window.addEventListener("pointermove", this.updatePointerPosition, {
      passive: true,
    });
    window.addEventListener("blur", this.clearPointerPosition);
    document.addEventListener("mouseleave", this.clearPointerPosition);
  }

  dispose() {
    if (this.scheduledSync != null) {
      window.cancelAnimationFrame(this.scheduledSync);
      this.scheduledSync = null;
    }
    if (this.scrollEndTimeout != null) {
      window.clearTimeout(this.scrollEndTimeout);
      this.scrollEndTimeout = null;
    }

    this.observer?.disconnect();
    this.observer = null;

    window.removeEventListener("scroll", this.handleScroll);
    window.removeEventListener("resize", this.updateControllerPositions);
    window.removeEventListener("pointermove", this.updatePointerPosition);
    window.removeEventListener("blur", this.clearPointerPosition);
    document.removeEventListener("mouseleave", this.clearPointerPosition);

    for (const controller of this.controllers.values()) {
      controller.dispose();
    }
    this.controllers.clear();
  }
}

function nodeContainsVideo(node: Node): boolean {
  if (node instanceof HTMLVideoElement) {
    return true;
  }

  return node instanceof HTMLElement && node.querySelector("video") != null;
}
