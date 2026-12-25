import { Effect } from "effect";
import {
  getAIProviderConnectionRequiredErrorProvider,
  isAIProviderConnectionRequiredError,
} from "@app/common/features/core/utils/ai-connection-errors";
import {
  extractYoutubeIdFromUrl,
  isUrlYTVideo,
} from "@app/common/features/social-media/utils/youtube-url";
import {
  isMemexLandingYoutubeDemoPage,
  isMemexUrl,
} from "@/features/core/utils/memex-url-utils";
import {
  MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT,
  MOBILE_DASHBOARD_BACK_REQUEST_MESSAGE_TYPE,
  MOBILE_DASHBOARD_BACK_STATE_MESSAGE_TYPE,
  MOBILE_OVERLAY_BACK_REQUEST_MESSAGE_TYPE,
  MOBILE_OVERLAY_BACK_STATE_MESSAGE_TYPE,
  type MobileDashboardBackRequestMessage,
  type MobileDashboardBackStateMessage,
  type MobileOverlayBackRequestMessage,
  type MobileOverlayBackStateMessage,
} from "@/features/mobile-browser/types";
import { getOverlayStackZIndex } from "@/features/core/utils/overlay-stack";
import type { GlobalUIPartDeps } from "./global-ui-host";

type OverlayDeps = Pick<
  GlobalUIPartDeps,
  | "services"
  | "events"
  | "fullScreenOverlayStore"
  | "setSharedState"
  | "emitSharedEvent"
  | "getActiveEditor"
>;

function isMobileOverlayBackRequest(
  value: unknown,
): value is MobileOverlayBackRequestMessage {
  return (
    value != null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    (value as Partial<MobileOverlayBackRequestMessage>).type ===
      MOBILE_OVERLAY_BACK_REQUEST_MESSAGE_TYPE
  );
}

export type OverlayRegistration = {
  id: string;
  close: () => void;
};

function isMobileDashboardBackRequest(
  value: unknown,
): value is MobileDashboardBackRequestMessage {
  return (
    value != null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    (value as Partial<MobileDashboardBackRequestMessage>).type ===
      MOBILE_DASHBOARD_BACK_REQUEST_MESSAGE_TYPE
  );
}

/**
 * Full-screen overlays, the overlay stack, Escape and the mobile back
 * button for BaseGlobalUILogic. The Logic owns the state; this part changes
 * it through its host.
 */
export class GlobalUIOverlayController {
  constructor(private readonly deps: OverlayDeps) {}

  private cleanUpEscapeListeners: (() => void) | null = null;
  private unsubscribeMobileDashboardBackListener: (() => void) | null = null;

  /** Ends the wait of the purchase whose result is on the screen. */
  private finishUpgradeResult: (() => void) | null = null;

  /**
   * A dialog can show data of the account that ends, such as its credits. The
   * video player shows none, so it goes on.
   */
  closeDialogOfEarlierAccount(): void {
    if (this.deps.fullScreenOverlayStore.getSnapshot()?.isClickThrough) return;
    this.clearFullScreenOverlayCloseTimer();
    this.deps.fullScreenOverlayStore.setState(null);
  }

  endUpgradeResultWait(): void {
    this.finishUpgradeResult?.();
    this.finishUpgradeResult = null;
  }

  /** Closes the full-screen overlay and stops the listeners on cleanup. */
  cleanUp(): void {
    this.clearFullScreenOverlayCloseTimer();
    this.deps.fullScreenOverlayStore.setState(null);
    this.cleanUpEscapeListeners?.();
    this.unsubscribeMobileDashboardBackListener?.();
    this.cleanUpEscapeListeners = null;
    this.unsubscribeMobileDashboardBackListener = null;
  }
  private overlayRegistry: OverlayRegistration[] = [];
  /** What the mobile app was last told about open overlays. */
  private mobileOverlayBackStateSent = false;
  private fullScreenOverlayCloseTimeout: ReturnType<typeof setTimeout> | null =
    null;

  showCurrentWindowTabImportOverlay = (): void => {
    this.showFullScreenOverlay(
      "current-window-tab-import",
      undefined,
      "document-body",
      false,
      true,
      true,
    );
  };

  private clearFullScreenOverlayCloseTimer(): void {
    if (this.fullScreenOverlayCloseTimeout != null) {
      clearTimeout(this.fullScreenOverlayCloseTimeout);
      this.fullScreenOverlayCloseTimeout = null;
    }
  }

  setupMobileDashboardBackListener() {
    this.unsubscribeMobileDashboardBackListener?.();
    if (!this.deps.services.globalUIBrowser.hasWindow()) {
      return;
    }

    const handleMobileDashboardBackRequest = (event: Event) => {
      const detail = (event as CustomEvent<unknown>).detail;
      if (isMobileOverlayBackRequest(detail)) {
        this.closeTopOverlayForMobileBack();
        return;
      }
      if (!isMobileDashboardBackRequest(detail)) {
        return;
      }

      this.deps.emitSharedEvent({ type: "dashboardBackRequested" });
    };

    const unsubscribeFromEvents = this.deps.events.listen((event) => {
      if (event.type !== "dashboardBackStateChanged") {
        return;
      }

      const sendMessage =
        this.deps.services.globalUIBrowser.getNativeMessageSender();
      if (!sendMessage) {
        return;
      }

      const message: MobileDashboardBackStateMessage = {
        type: MOBILE_DASHBOARD_BACK_STATE_MESSAGE_TYPE,
        canConsumeBack: event.canConsumeBack,
      };
      try {
        sendMessage(JSON.stringify(message));
      } catch {
        return;
      }
    });

    const unsubscribeFromWindow =
      this.deps.services.globalUIBrowser.listenToWindowEvent(
        MOBILE_CONTENT_SCRIPT_NATIVE_MESSAGE_EVENT,
        handleMobileDashboardBackRequest,
      );
    this.unsubscribeMobileDashboardBackListener = () => {
      unsubscribeFromWindow();
      unsubscribeFromEvents();
    };
  }

  setupEscapeListener() {
    this.cleanUpEscapeListeners?.();
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) {
        return;
      }

      if (!this.shouldHandleEscape()) {
        return;
      }

      if (this.overlayRegistry.length > 0) {
        const mostRecent =
          this.overlayRegistry[this.overlayRegistry.length - 1];
        e.preventDefault();
        e.stopPropagation();
        mostRecent.close();
      }
    };

    this.cleanUpEscapeListeners =
      this.deps.services.globalUIBrowser.listenToKeydown(handleEscape);
  }

  shouldHandleEscape = (): boolean => {
    const activeEditor = this.deps.getActiveEditor();
    return !(
      activeEditor?.isEmpty() === false && activeEditor.isFocused() === true
    );
  };

  showReadOnlyDemoAccountOverlay = (): void => {
    if (
      this.deps.fullScreenOverlayStore.getSnapshot()?.type ===
      "read-only-demo-account"
    ) {
      return;
    }
    this.showFullScreenOverlay(
      "read-only-demo-account",
      undefined,
      "document-body",
      false,
      true,
      true,
    );
  };

  showFullScreenOverlay = (
    type: string,
    props?: Record<string, unknown>,
    portalContainer: "shadow-root" | "document-body" = "document-body",
    isClickThrough?: boolean,
    dismissible: boolean = true,
    lockScroll?: boolean,
  ) => {
    this.clearFullScreenOverlayCloseTimer();

    this.deps.fullScreenOverlayStore.setState({
      type,
      props,
      portalContainer,
      isClickThrough,
      dismissible,
      closing: false,
      lockScroll,
    });
  };

  handleAIProviderConnectionRequiredError(error: unknown): boolean {
    if (!isAIProviderConnectionRequiredError(error)) {
      return false;
    }

    const provider = getAIProviderConnectionRequiredErrorProvider(error);
    this.showFullScreenOverlay(
      "ai-provider-connection-required",
      {
        provider,
        mode: provider ? "connection-failed" : "connection-required",
      },
      "document-body",
      false,
      true,
      true,
    );
    return true;
  }

  showUpgradeStatusOverlay(
    mode: "syncing" | "success" | "error",
    props?: Record<string, unknown>,
  ): void {
    this.showFullScreenOverlay(
      "upgrade-status",
      {
        mode,
        ...props,
      },
      "document-body",
      false,
      false,
    );
  }

  hideUpgradeStatusOverlay(): void {
    if (
      this.deps.fullScreenOverlayStore.getSnapshot()?.type === "upgrade-status"
    ) {
      this.hideFullScreenOverlay();
    }
  }

  /** Ends when the user closes the result, or when the account changes. */
  showUpgradeSuccessOverlay(
    usageBalanceMicrosTotal: number,
  ): Effect.Effect<void> {
    return this.showUpgradeResult("success", { usageBalanceMicrosTotal });
  }

  showUpgradeErrorOverlay(message: string): Effect.Effect<void> {
    return this.showUpgradeResult("error", { message });
  }

  private showUpgradeResult(
    mode: "success" | "error",
    props: Record<string, unknown>,
  ): Effect.Effect<void> {
    return Effect.callback((resume) => {
      const finish = () => resume(Effect.void);
      this.finishUpgradeResult = finish;
      this.showUpgradeStatusOverlay(mode, {
        ...props,
        onClose: () => {
          this.hideUpgradeStatusOverlay();
          finish();
        },
      });
    });
  }

  openVideoMiniPlayer = async (youtubeId: string, startTime?: number) => {
    const currentUrl = this.deps.services.globalUIBrowser.getCurrentUrl();
    const isMemexPage = isMemexUrl(currentUrl);
    if (!isMemexPage && !isUrlYTVideo(currentUrl)) {
      const videoUrl = `https://www.youtube.com/watch?v=${youtubeId}${
        startTime ? `&t=${startTime}` : ""
      }`;
      this.deps.services.globalUIBrowser.openNewTab(videoUrl);
      return;
    }

    const currentYoutubeId = extractYoutubeIdFromUrl(currentUrl);
    const shouldSeekOnPagePlayer =
      currentYoutubeId === youtubeId ||
      isMemexLandingYoutubeDemoPage(currentUrl);

    if (shouldSeekOnPagePlayer) {
      const videoService = this.deps.services.video;
      const players = await videoService.findVideoPlayers();
      const matchingPlayer = players.find((player) => {
        const videoUrl = player.getVideoUrl();
        if (!videoUrl) {
          return false;
        }
        return extractYoutubeIdFromUrl(videoUrl) === youtubeId;
      });
      if (matchingPlayer) {
        matchingPlayer.setCurrentTime(startTime || 0);
        return;
      }
    }

    this.showFullScreenOverlay(
      "video-mini-player",
      { youtubeId, startTime },
      "document-body",
      true,
    );
  };

  hideFullScreenOverlay = () => {
    const overlay = this.deps.fullScreenOverlayStore.getSnapshot();

    if (!overlay) {
      return;
    }

    if (overlay.closing) {
      return;
    }

    this.deps.fullScreenOverlayStore.setState({
      ...overlay,
      closing: true,
    });

    this.clearFullScreenOverlayCloseTimer();

    this.fullScreenOverlayCloseTimeout = setTimeout(() => {
      this.fullScreenOverlayCloseTimeout = null;
      this.deps.fullScreenOverlayStore.setState(null);
    }, 180);
  };

  registerOverlay = (registration: OverlayRegistration) => {
    this.overlayRegistry = this.overlayRegistry.filter(
      (reg) => reg.id !== registration.id,
    );
    // Add to the end (most recent)
    this.overlayRegistry.push(registration);
    this.syncOverlayRegistryState();
  };

  unregisterOverlay = (id: string) => {
    this.overlayRegistry = this.overlayRegistry.filter((reg) => reg.id !== id);
    this.syncOverlayRegistryState();
  };

  private syncOverlayRegistryState() {
    this.syncMobileOverlayBackState();
    this.deps.setSharedState({
      overlayIds: this.overlayRegistry.map(({ id }) => id),
    });
  }

  /**
   * Tells the mobile app whether an overlay is open, so the Android back
   * button closes the topmost one before it navigates.
   */
  private syncMobileOverlayBackState() {
    const hasOpenOverlay = this.overlayRegistry.length > 0;
    if (hasOpenOverlay !== this.mobileOverlayBackStateSent) {
      this.postMobileOverlayBackState(hasOpenOverlay);
    }
  }

  private postMobileOverlayBackState(hasOpenOverlay: boolean) {
    const sendMessage =
      this.deps.services.globalUIBrowser.getNativeMessageSender();
    if (!sendMessage) {
      return;
    }
    const message: MobileOverlayBackStateMessage = {
      type: MOBILE_OVERLAY_BACK_STATE_MESSAGE_TYPE,
      hasOpenOverlay,
    };
    sendMessage(JSON.stringify(message));
    this.mobileOverlayBackStateSent = hasOpenOverlay;
  }

  /** The Android back button: closes the topmost overlay, as Escape does. */
  private closeTopOverlayForMobileBack() {
    const mostRecent = this.overlayRegistry[this.overlayRegistry.length - 1];
    if (!mostRecent) {
      // The app still thought an overlay was open; correct it.
      this.postMobileOverlayBackState(false);
      return;
    }
    mostRecent.close();
  }

  getOverlayZIndex = (id: string): number => {
    const registeredIndex = this.overlayRegistry.findIndex(
      (reg) => reg.id === id,
    );
    return getOverlayStackZIndex(registeredIndex, this.overlayRegistry.length);
  };
}
