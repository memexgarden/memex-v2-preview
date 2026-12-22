import { getMobileYoutubePlayerContainer } from "../../utils/youtube-injection-surface";
import {
  MOBILE_SPEED_CONTROL_CONTAINER_ID,
  YOUTUBE_RUNTIME_VERSION_ATTRIBUTE,
} from "./constants";
import {
  startMobileYoutubeChromeCleanup,
  type MobileYoutubeChromeCleanupHandle,
} from "./mobile-youtube-cleanup";
import { applyTemporaryInlineStyles } from "./temporary-inline-styles";
import type { YoutubeInjectionPage } from "./youtube-injection-page";
import type { YouTubeInjectionCore } from "./youtube-injection-types";
import type { YoutubeMainMount } from "./youtube-main-mount";

type TemporaryStyles = ReturnType<typeof applyTemporaryInlineStyles>;

/**
 * Places the main mount point and the speed control anchor on the mobile
 * YouTube page. It owns the animation frames that publish them, the YouTube
 * chrome cleanup and the temporary styles of the page.
 */
export function createYoutubeMobileMount(
  ctx: Pick<YouTubeInjectionCore, "getState" | "setState"> & {
    page: Pick<
      YoutubeInjectionPage,
      | "getDocument"
      | "getRuntimeVersion"
      | "getViewerIntegration"
      | "isMobile"
      | "isYoutubePage"
    >;
    mainMount: Pick<
      YoutubeMainMount,
      "getOrCreate" | "markInternalRemoval" | "removeDuplicates"
    >;
    isCurrentGeneration: (generation: number) => boolean;
    isCurrentYoutubeContent: () => boolean;
    hasVideoPlayer: () => boolean;
  },
) {
  const { page } = ctx;
  let publishFrames: number[] = [];
  let pendingCleanup: MobileYoutubeChromeCleanupHandle | null = null;
  let pendingMainMountGeneration: number | null = null;
  let chromeCleanupGeneration: number | null = null;
  let appStyles: TemporaryStyles | null = null;
  let bodyStyles: TemporaryStyles | null = null;

  const cancelPublish = () => {
    for (const frame of publishFrames) {
      window.cancelAnimationFrame(frame);
    }
    publishFrames = [];
  };

  const cancelCleanup = () => {
    pendingCleanup?.cancel();
    pendingCleanup = null;
  };

  const runChromeCleanup = (generation: number) => {
    cancelCleanup();

    const cleanup = startMobileYoutubeChromeCleanup({
      document: page.getDocument(),
      window,
      isCurrent: () => ctx.isCurrentGeneration(generation),
    });
    pendingCleanup = cleanup;

    return cleanup.ready.finally(() => {
      if (pendingCleanup === cleanup) {
        pendingCleanup = null;
      }
    });
  };

  const schedulePublish = (params: {
    container: HTMLElement;
    speedControlAnchor: HTMLElement;
    generation: number;
  }) => {
    cancelPublish();
    const firstFrame = window.requestAnimationFrame(() => {
      const secondFrame = window.requestAnimationFrame(() => {
        publishFrames = [];

        if (
          !ctx.isCurrentGeneration(params.generation) ||
          !params.container.isConnected ||
          !params.speedControlAnchor.isConnected
        ) {
          return;
        }

        const state = ctx.getState();
        if (
          state.mountPoint !== params.container ||
          state.mobileSpeedControlAnchor !== params.speedControlAnchor ||
          !state.hasVideoPlayer
        ) {
          ctx.setState({
            mountPoint: params.container,
            mobileSpeedControlAnchor: params.speedControlAnchor,
            hasVideoPlayer: true,
          });
        }
      });

      publishFrames = [secondFrame];
    });

    publishFrames = [firstFrame];
  };

  const restoreAppStyles = () => {
    appStyles?.restore();
    appStyles = null;
  };

  const restoreBodyStyles = () => {
    bodyStyles?.restore();
    bodyStyles = null;
  };

  const applyDocumentLayout = () => {
    const body = page.getDocument().body;
    if (bodyStyles?.element === body) {
      return;
    }
    restoreBodyStyles();
    bodyStyles = applyTemporaryInlineStyles(body, [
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
  };

  const getSpeedControlAnchorCandidates = (): HTMLElement[] =>
    Array.from(
      page
        .getDocument()
        .querySelectorAll<HTMLElement>(`#${MOBILE_SPEED_CONTROL_CONTAINER_ID}`),
    );

  const getOrCreateSpeedControlAnchor = () => {
    const candidates = getSpeedControlAnchorCandidates();
    const currentRuntimeVersion = page.getRuntimeVersion();
    const currentAnchor = ctx.getState().mobileSpeedControlAnchor;
    const existingAnchor =
      (currentAnchor instanceof HTMLElement &&
      currentAnchor.isConnected &&
      candidates.includes(currentAnchor)
        ? currentAnchor
        : candidates.find(
            (candidate) =>
              candidate.getAttribute(YOUTUBE_RUNTIME_VERSION_ATTRIBUTE) ===
              currentRuntimeVersion,
          )) ??
      candidates[0] ??
      null;

    if (existingAnchor instanceof HTMLElement) {
      if (currentAnchor !== existingAnchor) {
        existingAnchor.replaceChildren();
      }
      existingAnchor.setAttribute(
        YOUTUBE_RUNTIME_VERSION_ATTRIBUTE,
        currentRuntimeVersion,
      );
      for (const candidate of getSpeedControlAnchorCandidates()) {
        if (candidate !== existingAnchor) {
          candidate.remove();
        }
      }
      return existingAnchor;
    }

    const anchor = page.getDocument().createElement("div");
    anchor.id = MOBILE_SPEED_CONTROL_CONTAINER_ID;
    anchor.setAttribute(
      YOUTUBE_RUNTIME_VERSION_ATTRIBUTE,
      currentRuntimeVersion,
    );
    return anchor;
  };

  const checkSpeedControlAnchor = (target: HTMLElement | null) => {
    const anchor = getOrCreateSpeedControlAnchor();
    anchor.style.width = "100%";
    anchor.style.maxWidth = "100%";
    anchor.style.alignSelf = "stretch";
    anchor.style.position = "relative";
    anchor.style.zIndex = "2";

    const isCorrectPosition =
      target instanceof HTMLElement
        ? target.parentElement === anchor.parentElement &&
          target.previousElementSibling === anchor
        : anchor.parentElement === page.getDocument().body;

    if (
      target instanceof HTMLElement &&
      target !== anchor &&
      !isCorrectPosition
    ) {
      target.parentElement?.insertBefore(anchor, target);
    } else if (!isCorrectPosition) {
      page.getDocument().body.appendChild(anchor);
    }

    return anchor;
  };

  const mount = (existingContainer: HTMLElement | null, generation: number) => {
    const target = getMobileYoutubePlayerContainer(page.getDocument());
    const container = ctx.mainMount.getOrCreate(existingContainer);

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
        : container.parentElement === page.getDocument().body;

    if (
      target instanceof HTMLElement &&
      target !== container &&
      !isCorrectPosition
    ) {
      if (container.isConnected) {
        ctx.mainMount.markInternalRemoval(container);
      }
      target.insertAdjacentElement("afterend", container);
    } else if (!isCorrectPosition) {
      if (container.isConnected) {
        ctx.mainMount.markInternalRemoval(container);
      }
      page.getDocument().body.appendChild(container);
    }
    ctx.mainMount.removeDuplicates(container);
    const speedControlAnchor = checkSpeedControlAnchor(target);
    schedulePublish({ container, speedControlAnchor, generation });
  };

  return {
    restoreAppStyles,
    restoreBodyStyles,

    /** Stops the pending publish frames and the YouTube chrome cleanup. */
    cancelPending: () => {
      cancelPublish();
      cancelCleanup();
      pendingMainMountGeneration = null;
      chromeCleanupGeneration = null;
    },

    isPlayerLoaded: () => {
      if (!page.isMobile() || !page.isYoutubePage()) {
        return true;
      }

      if (
        page.getViewerIntegration() != null &&
        ctx.isCurrentYoutubeContent()
      ) {
        return true;
      }

      return (
        ctx.hasVideoPlayer() ||
        getMobileYoutubePlayerContainer(page.getDocument()) != null
      );
    },

    hideAppWhileWaitingForPlayer: () => {
      if (!page.isMobile() || !page.isYoutubePage()) {
        return;
      }

      const youtubeApp = page.getDocument().querySelector("#app");
      if (appStyles?.element === youtubeApp) {
        return;
      }
      restoreAppStyles();
      if (youtubeApp instanceof HTMLElement) {
        appStyles = applyTemporaryInlineStyles(youtubeApp, [
          ["opacity", "0"],
          ["pointer-events", "none"],
        ]);
      }
    },

    checkMainMountPoint: (
      existingContainer: HTMLElement | null,
      generation: number,
    ) => {
      if (pendingMainMountGeneration === generation) {
        return;
      }

      pendingMainMountGeneration = generation;

      try {
        applyDocumentLayout();

        if (chromeCleanupGeneration !== generation) {
          chromeCleanupGeneration = generation;
          void runChromeCleanup(generation);
        }
        if (!ctx.isCurrentGeneration(generation)) {
          return;
        }

        mount(existingContainer, generation);
      } finally {
        if (pendingMainMountGeneration === generation) {
          pendingMainMountGeneration = null;
        }
      }
    },

    removeSpeedControlAnchor: () => {
      const anchor = page
        .getDocument()
        .getElementById(MOBILE_SPEED_CONTROL_CONTAINER_ID);
      if (anchor instanceof HTMLElement) {
        anchor.remove();
      }

      if (ctx.getState().mobileSpeedControlAnchor != null) {
        ctx.setState({ mobileSpeedControlAnchor: null });
      }
    },
  };
}
